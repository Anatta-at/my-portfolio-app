# backend/main.py
# pyright: ignore [reportMissingImports, reportMissingModuleSource]
import os
import base64
import datetime
from datetime import timedelta
from typing import Dict, Optional, List, Any
import jwt
from jwt import PyJWKClient
import pandas as pd
from dotenv import load_dotenv

# โหลด .env จาก parent directory ถ้าจำเป็น
dotenv_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.env')
load_dotenv(dotenv_path)

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

# ==========================================
# IMPORT ENGINES (ระบบคำนวณพอร์ตของคุณ)
# ==========================================
from engine.data_fetcher import get_db_connection, YahooFinanceFetcher, SETDataFetcher
from engine.core_optimizer import BlackLittermanEngine, GeneticPortfolioOptimizer
from analysis.backtester import BacktestEngine

# ==========================================
# INITIALIZE APP
# ==========================================

app = FastAPI(
    title="Intelliportfolio Pro (Core Engine)", 
    description="Portfolio Optimization API (Auth managed by Clerk)",
    version="8.0"
)

@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request, exc):
    errors = exc.errors()
    print(f"❌ Pydantic Validation Error on {request.url.path}: {errors}")
    err_msgs = [f"{'.'.join(str(l) for l in err.get('loc', [])[1:])}: {err.get('msg')}" for err in errors]
    detailed_msg = "ข้อมูลไม่ถูกต้อง: " + ", ".join(err_msgs)
    return JSONResponse(
        status_code=422,
        content={"status": "error", "detail": errors, "message": detailed_msg}
    )

allowed_origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
if not allowed_origins:
    allowed_origins = ["http://localhost:3000"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    # เบราว์เซอร์ไม่อนุญาต "*" ร่วมกับ allow_credentials=True
    allow_credentials="*" not in allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ==========================================
# CLERK JWT VERIFICATION
# ==========================================
_jwk_client: Optional[PyJWKClient] = None

def _get_clerk_issuer_and_jwks():
    pk = os.getenv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "")
    issuer = os.getenv("CLERK_ISSUER", "").rstrip("/")
    if not issuer and pk:
        parts = pk.split("_")
        if len(parts) >= 3:
            b64 = parts[2] + "=" * (-len(parts[2]) % 4)
            try:
                domain = base64.b64decode(b64).decode("utf-8").rstrip("$")
                issuer = f"https://{domain}"
            except Exception:
                issuer = ""
    jwks_url = os.getenv("CLERK_JWKS_URL", "") or (f"{issuer}/.well-known/jwks.json" if issuer else "")
    return issuer, jwks_url

def require_clerk_user(authorization: Optional[str] = Header(default=None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization[7:].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Empty Bearer token")

    global _jwk_client
    issuer, jwks_url = _get_clerk_issuer_and_jwks()
    if not jwks_url:
        raise HTTPException(status_code=500, detail="Clerk JWKS URL is not configured")

    try:
        if _jwk_client is None:
            _jwk_client = PyJWKClient(jwks_url, cache_keys=True)
        signing_key = _jwk_client.get_signing_key_from_jwt(token)
        decode_kwargs: Dict[str, Any] = {
            "algorithms": ["RS256"],
            "options": {"verify_aud": False},
        }
        if issuer:
            decode_kwargs["issuer"] = issuer
        payload = jwt.decode(token, signing_key.key, **decode_kwargs)
        sub = payload.get("sub")
        if not sub:
            raise HTTPException(status_code=401, detail="Token missing subject")
        return str(sub)
    except HTTPException:
        raise
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    except Exception:
        raise HTTPException(status_code=401, detail="Failed to verify authentication token")

# ==========================================
# โครงสร้างรับข้อมูลสำหรับจัดพอร์ต
# ==========================================
class OptimizeRequest(BaseModel):
    user_id: Optional[str] = None  # รหัสจาก Clerk
    portfolio_name: Optional[str] = "My Portfolio"
    user_custom_views: Optional[Dict[str, Any]] = None 
    # ✅ ปรับช่วง Validation ให้ยืดหยุ่นและรองรับหุ้นได้ถึง 50 ตัว (SET50)
    target_beta: float = Field(default=1.0, ge=0.1, le=3.0)
    max_stocks: int = Field(default=5, ge=3, le=50) 
    max_weight_per_asset: Optional[float] = Field(default=0.40, ge=0.01, le=1.0)
    start_date: str = "2024-01-01"
    end_date: str = "2024-12-01"
    
    budget: Optional[float] = Field(default=100000.0, ge=1.0)
    target_amount: Optional[float] = None
    duration_years: Optional[int] = Field(default=5, ge=1, le=100)
    locked_stocks: Optional[List[str]] = []
    sectors: Optional[List[str]] = []


class TemplateRequest(BaseModel):
    user_id: str
    portfolio_name: str
    target_beta: float
    budget: float
    target_amount: Optional[float] = None
    duration_years: int
    expected_return: float
    portfolio_volatility: float
    portfolio_data: list
    locked_stocks: Optional[List[str]] = []

class DeletePortfoliosRequest(BaseModel):
    portfolio_ids: List[int]
    clerk_id: str

class SyncUserRequest(BaseModel):
    clerk_id: str
    email: Optional[str] = None
    full_name: Optional[str] = None

# ==========================================
# ==========================================
# 🌟 ฟังก์ชันคำนวณความน่าจะเป็นที่เป้าหมายสำเร็จ (Monte Carlo / GBM formula) 🌟
# ==========================================
def calculate_success_probability(budget: float, target_amount: Optional[float], duration_years: int, expected_return: float, portfolio_volatility: float) -> float:
    import math
    if not target_amount or target_amount <= budget:
        return 1.0
    if budget <= 0:
        return 0.0
    if portfolio_volatility <= 0:
        terminal_value = budget * math.exp(expected_return * duration_years)
        return 1.0 if terminal_value >= target_amount else 0.0
    
    t = max(float(duration_years), 0.0)
    if t == 0.0:
        terminal_value = budget * math.exp(expected_return * t)
        return 1.0 if terminal_value >= target_amount else 0.0
        
    mu = float(expected_return)
    sigma = float(portfolio_volatility)
    
    m = math.log(budget) + (mu - 0.5 * (sigma ** 2)) * t
    s = sigma * math.sqrt(t)
    
    x = (m - math.log(target_amount)) / s
    prob = 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))
    return min(max(prob, 0.0), 1.0)

# 🌟 ฟังก์ชันคำนวณคาดการณ์มูลค่าเงินในอนาคต (ช่วงสูงสุด-ต่ำสุด 1 Std Dev) 🌟
# ==========================================
def calculate_forecast_range(budget: float, duration_years: int, expected_return: float, portfolio_volatility: float) -> dict:
    import math
    if budget <= 0:
        return {"lower": 0.0, "upper": 0.0}
    t = max(float(duration_years), 0.0)
    mu = float(expected_return)
    sigma = float(portfolio_volatility)
    
    # 1 standard deviation for 68% confidence interval
    m = math.log(budget) + (mu - 0.5 * (sigma ** 2)) * t
    s = sigma * math.sqrt(t)
    
    lower = math.exp(m - s)
    upper = math.exp(m + s)
    return {"lower": round(lower, 2), "upper": round(upper, 2)}

# 🌟 ฟังก์ชันบันทึกข้อมูลลง PostgreSQL 🌟
# ==========================================
def save_portfolio_to_db(clerk_id: str, name: str, beta: float, budget: float, target_amount: Optional[float], duration: int, portfolio_data: list, exp_ret: float, port_vol: float, locked_stocks: Optional[List[str]] = None):
    # ถ้าไม่มี user_id (ผู้ใช้ไม่ได้ล็อกอิน) ให้ข้ามการบันทึกไป
    if not clerk_id:
        print("⚠️ ข้ามการบันทึก: ไม่พบ Clerk ID")
        return

    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()

        # 1. Upsert User (สร้าง user ใหม่ถ้ายังไม่มี หรืออัปเดตเวลาเข้าใช้งาน)
        cursor.execute("""
            INSERT INTO users (clerk_id) 
            VALUES (%s) 
            ON CONFLICT (clerk_id) 
            DO UPDATE SET last_login_at = CURRENT_TIMESTAMP;
        """, (clerk_id,))

        # คำนวณความน่าจะเป็นที่จะสำเร็จ
        success_prob = calculate_success_probability(budget, target_amount, duration, exp_ret, port_vol)

        # 2. บันทึกข้อมูลพอร์ตหลัก (portfolios)
        cursor.execute("""
            INSERT INTO portfolios 
            (clerk_id, name, target_beta, budget, target_amount, duration_years, expected_return, portfolio_volatility, success_probability)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id;
        """, (clerk_id, name, beta, budget, target_amount, duration, float(exp_ret), float(port_vol), success_prob))
        
        result = cursor.fetchone()
        portfolio_id = result[0] if result else None

        # 3. บันทึกข้อมูลหุ้นรายตัวในพอร์ต (portfolio_assets) พร้อมสถานะการล็อก
        clean_locked = [t.replace(".BK", "").strip().upper() for t in (locked_stocks or [])]
        asset_query = """
            INSERT INTO portfolio_assets (portfolio_id, ticker, weight, beta, is_locked)
            VALUES (%s, %s, %s, %s, %s)
        """
        for asset in portfolio_data:
            clean_ticker = asset['Ticker'].replace(".BK", "").strip().upper()
            is_locked = clean_ticker in clean_locked
            cursor.execute(asset_query, (
                portfolio_id,
                asset['Ticker'],
                float(asset['Weight']),
                float(asset.get('Beta', 1.0)),
                is_locked
            ))

        conn.commit()
        cursor.close()
        print(f"✅ บันทึกพอร์ต (ID: {portfolio_id}) ลงฐานข้อมูลสำเร็จ!")
        return portfolio_id

    except Exception as e:
        if conn:
            conn.rollback()
        print(f"❌ Database Error: {e}")
        return None
    finally:
        if conn:
            conn.close()

# ==========================================
# API สำหรับจัดการข้อมูล User Sync
# ==========================================
@app.post("/api/users/sync")
def sync_user(req: SyncUserRequest, current_user: str = Depends(require_clerk_user)):
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO users (clerk_id, email, full_name) 
            VALUES (%s, %s, %s) 
            ON CONFLICT (clerk_id) 
            DO UPDATE SET 
                email = EXCLUDED.email,
                full_name = EXCLUDED.full_name,
                last_login_at = CURRENT_TIMESTAMP;
        """, (current_user, req.email, req.full_name))
        conn.commit()
        cursor.close()
        return {"status": "success"}
    except Exception as e:
        print(f"❌ DB Error in sync_user: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

# ==========================================
# API สำหรับคำนวณและจัดพอร์ตการลงทุน
# ==========================================
@app.post("/api/optimize")
def optimize_portfolio(req: OptimizeRequest, current_user: str = Depends(require_clerk_user)):
    try:
        # 1. ดึงรายชื่อหุ้น SET50 ล่าสุด
        tickers = SETDataFetcher.get_set50_tickers()
        
        # 1.5 กรองหุ้นตาม Sector (ถ้ามีส่งมา)
        clean_locked = [t.replace(".BK", "").strip().upper() for t in (req.locked_stocks or [])]
        if req.sectors:
            tickers = SETDataFetcher.filter_by_sector(tickers, req.sectors)
            # สำคัญ: ผนวกหุ้นที่ถูกเลือกล็อกกลับเข้ามาด้วยเสมอ ไม่ให้ตัวกรอง Sector ตัดหุ้นที่ต้องการล็อกทิ้ง
            if clean_locked:
                tickers = list(dict.fromkeys(tickers + clean_locked))
            # ถ้ากรองแล้วเหลือน้อยกว่า max_stocks ให้ปรับ max_stocks ลงมา
            if len(tickers) < req.max_stocks:
                req.max_stocks = max(3, len(tickers))
        elif clean_locked:
            # มั่นใจว่าหุ้นที่เลือกล็อกมีอยู่ในรายการ candidate tickers
            tickers = list(dict.fromkeys(tickers + clean_locked))
        
        # 2. ดึงข้อมูลราคาจาก Yahoo Finance และคำนวณ Beta/Covariance
        cov_matrix, calc_betas = YahooFinanceFetcher.get_market_data_with_beta(tickers)
        
        valid_tickers = list(cov_matrix.columns)
        market_caps = SETDataFetcher.get_market_caps(valid_tickers)
        
        # 3. จัดการค่า Beta รายตัว
        actual_betas_series = pd.Series({t: round(calc_betas.get(t, 1.0), 2) for t in valid_tickers})

        # 4. เตรียมมุมมองนักวิเคราะห์ (Investor Views)
        views_data = {}
        if req.user_custom_views:
            for symbol, val in req.user_custom_views.items():
                clean_sym = symbol.replace(".BK", "").strip().upper()
                if clean_sym in valid_tickers:
                    try:
                        f_val = float(val)
                        return_view = f_val / 100.0 if abs(f_val) > 1.0 else f_val
                        views_data[clean_sym] = {"return_view": return_view, "variance": 0.05}
                    except (ValueError, TypeError):
                        pass
        
        # 5. ประมวลผล Black-Litterman
        bl_engine = BlackLittermanEngine()
        adj_returns, updated_cov = bl_engine.calculate_posterior(market_caps, cov_matrix, views_data)
        
        # 6. ค้นหาพอร์ตที่ดีที่สุดด้วย Genetic Algorithm (GA)
        ga_engine = GeneticPortfolioOptimizer()
        portfolio_df, final_ret, final_vol = ga_engine.run_optimization(
            tickers=valid_tickers, 
            bl_returns=adj_returns, 
            cov_matrix=updated_cov, 
            market_caps=market_caps,
            target_beta=req.target_beta, 
            max_stocks=req.max_stocks,
            actual_betas=actual_betas_series,
            locked_stocks=req.locked_stocks,
            max_weight_per_asset=req.max_weight_per_asset or 0.40
        )
        
        # 7. กรองหุ้นและแปลงเป็น List Dictionary
        # คงหุ้นที่มีสัดส่วน > 1% หรือหุ้นที่ถูกล็อกไว้เสมอ (ไม่ให้หุ้นล็อกถูกทิ้ง)
        final_portfolio = portfolio_df[(portfolio_df['Weight'] > 0.01) | (portfolio_df['Ticker'].isin(clean_locked))].copy().fillna(0.0)
        weights_dict = dict(zip(final_portfolio['Ticker'], final_portfolio['Weight']))
        portfolio_records = final_portfolio.to_dict(orient="records") # type: ignore

        # ✅ แก้ไข: สลับลำดับ — ทำ Backtest ก่อน แล้วค่อยบันทึก DB
        # ก่อน: บันทึก DB ก่อน → ถ้า Backtest fail ข้อมูลใน DB จะ inconsistent
        # หลัง: Backtest ก่อน ถ้าสำเร็จค่อยบันทึก ป้องกัน data inconsistency
        
        # 8. ทดสอบย้อนหลัง (Backtest) — ย้ายมาทำก่อนบันทึก DB
        # จำกัดช่วงเวลา Historical Backtest สูงสุดไม่เกิน 5 ปีย้อนหลัง ป้องกันข้อมูลหุ้นขาดช่วงและกราฟหลุดสเกล
        bt_start = req.start_date
        try:
            s_dt = datetime.datetime.strptime(req.start_date, "%Y-%m-%d")
            e_dt = datetime.datetime.strptime(req.end_date, "%Y-%m-%d")
            if (e_dt - s_dt).days > 5 * 365 + 30:
                bt_start = (e_dt - timedelta(days=5 * 365)).strftime("%Y-%m-%d")
        except Exception:
            pass
        bt_engine = BacktestEngine()
        bt_results = bt_engine.run_backtest(weights_dict, bt_start, req.end_date)
        
        success_prob = calculate_success_probability(req.budget or 100000.0, req.target_amount, req.duration_years or 5, final_ret, final_vol)
        forecast_range = calculate_forecast_range(req.budget or 100000.0, req.duration_years or 5, final_ret, final_vol)

        # 🌟 บันทึกข้อมูลลง PostgreSQL หลังจาก Backtest สำเร็จแล้วเท่านั้น 🌟
        port_id = save_portfolio_to_db(
            clerk_id=current_user,
            name=req.portfolio_name or "My Portfolio",
            beta=req.target_beta,
            budget=req.budget or 100000.0,
            target_amount=req.target_amount,
            duration=req.duration_years or 5,
            portfolio_data=portfolio_records,
            exp_ret=final_ret,
            port_vol=final_vol,
            locked_stocks=req.locked_stocks
        )
        if not port_id:
            raise HTTPException(status_code=500, detail="ไม่สามารถบันทึกพอร์ตลงฐานข้อมูลได้")
        
        # 9. ส่งผลลัพธ์กลับไปให้หน้า Dashboard
        return {
            "status": "success",
            "portfolio_id": port_id,
            "metadata": {
                "user_id": current_user,
                "target_beta": req.target_beta,
                "budget": req.budget,
                "target_amount": req.target_amount,
                "duration_years": req.duration_years,
                "success_probability": success_prob,
                "forecast_lower": forecast_range["lower"],
                "forecast_upper": forecast_range["upper"],
                "max_stocks_set": req.max_stocks,
                "view_source": "PostgreSQL Database",
                "backtest_period": f"{req.start_date} to {req.end_date}",
                "investor_views": req.user_custom_views or {}
            },
            "portfolio": portfolio_records,
            "backtest": bt_results
        }
        
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        # ✅ แก้ไข: ใช้ HTTPException แทน return {"status": "error"}
        # ก่อน: return HTTP 200 พร้อม {"status": "error"} — ผิดหลัก REST API
        # หลัง: raise HTTPException(500) ให้ client รู้ว่าเกิด server error จริงๆ
        raise HTTPException(status_code=500, detail=str(e))

# ==========================================
# 🌟 API สำหรับบันทึกพอร์ตสำเร็จรูป (Template) 🌟
# ==========================================
@app.post("/api/portfolios/template")
def create_template_portfolio(req: TemplateRequest, current_user: str = Depends(require_clerk_user)):
    try:
        port_id = save_portfolio_to_db(
            clerk_id=current_user,
            name=req.portfolio_name,
            beta=req.target_beta,
            budget=req.budget,
            target_amount=req.target_amount,
            duration=req.duration_years,
            portfolio_data=req.portfolio_data,
            exp_ret=req.expected_return,
            port_vol=req.portfolio_volatility,
            locked_stocks=req.locked_stocks
        )
        if port_id:
            return {"status": "success", "portfolio_id": port_id}
        raise HTTPException(status_code=500, detail="Failed to save template to database")
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail="Database error")

# ==========================================
# 🌟 API สำหรับดึงประวัติพอร์ตการลงทุนทั้งหมด 🌟
# ==========================================
@app.get("/api/portfolios")
def get_user_portfolios(current_user: str = Depends(require_clerk_user)):
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        
        cursor.execute("""
            SELECT id, target_beta, budget, target_amount, duration_years, expected_return, portfolio_volatility, created_at, success_probability, name
            FROM portfolios
            WHERE clerk_id = %s
            ORDER BY created_at DESC;
        """, (current_user,))
        
        rows = cursor.fetchall()
        portfolios = []
        for r in rows:
            prob = r[8]
            if prob is None and r[2] is not None and r[5] is not None and r[6] is not None:
                prob = calculate_success_probability(
                    float(r[2]),
                    float(r[3]) if r[3] is not None else None,
                    r[4] or 5,
                    float(r[5]),
                    float(r[6])
                )
            
            # คำนวณขอบเขตคาดการณ์ในอนาคต (Forecast Range)
            forecast_lower = None
            forecast_upper = None
            if r[2] is not None and r[5] is not None and r[6] is not None:
                fc = calculate_forecast_range(float(r[2]), r[4] or 5, float(r[5]), float(r[6]))
                forecast_lower = fc["lower"]
                forecast_upper = fc["upper"]
                
            portfolios.append({
                "id": r[0],
                "target_beta": float(r[1]) if r[1] is not None else None,
                "budget": float(r[2]) if r[2] is not None else None,
                "target_amount": float(r[3]) if r[3] is not None else None,
                "duration_years": r[4],
                "expected_return": float(r[5]) if r[5] is not None else None,
                "portfolio_volatility": float(r[6]) if r[6] is not None else None,
                "created_at": r[7].isoformat() if r[7] is not None else None,
                "success_probability": float(prob) if prob is not None else None,
                "forecast_lower": forecast_lower,
                "forecast_upper": forecast_upper,
                "name": r[9] if len(r) > 9 else "My Portfolio"
            })
            
        cursor.close()
        return {"status": "success", "portfolios": portfolios}
    except Exception as e:
        print(f"❌ DB Error in get_user_portfolios: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

# ==========================================
# 🌟 API สำหรับดึงข้อมูลรายละเอียดพอร์ตและประมวลผล Backtest 🌟
# ==========================================
@app.post("/api/portfolios/delete")
def delete_portfolios(req: DeletePortfoliosRequest, current_user: str = Depends(require_clerk_user)):
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        
        deleted_count = 0
        for pid in req.portfolio_ids:
            cursor.execute("DELETE FROM portfolios WHERE id = %s AND clerk_id = %s", (pid, current_user))
            deleted_count += cursor.rowcount
            
        conn.commit()
        cursor.close()
        if deleted_count == 0:
            raise HTTPException(status_code=404, detail="No matching portfolios found to delete")
        return {"status": "success", "message": "Portfolios deleted successfully", "deleted_count": deleted_count}
    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        print(f"❌ DB Error in delete_portfolios: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

@app.get("/api/portfolios/{portfolio_id}")
def get_portfolio_details(portfolio_id: int, current_user: str = Depends(require_clerk_user)):
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        
        # 1. ดึงรายละเอียดพอร์ต
        cursor.execute("""
            SELECT id, target_beta, budget, target_amount, duration_years, expected_return, portfolio_volatility, created_at, clerk_id, success_probability, name
            FROM portfolios
            WHERE id = %s;
        """, (portfolio_id,))
        p_row = cursor.fetchone()
        if not p_row:
            cursor.close()
            raise HTTPException(status_code=404, detail="Portfolio not found")
        
        # ✅ ตรวจสอบว่าพอร์ตนี้เป็นของ user ที่เรียกมาจริงๆ
        if p_row[8] != current_user:
            cursor.close()
            raise HTTPException(status_code=403, detail="Access denied: This portfolio belongs to another user")
            
        prob = p_row[9]
        if prob is None and p_row[2] is not None and p_row[5] is not None and p_row[6] is not None:
            prob = calculate_success_probability(
                float(p_row[2]),
                float(p_row[3]) if p_row[3] is not None else None,
                p_row[4] or 5,
                float(p_row[5]),
                float(p_row[6])
            )
            
        # คำนวณขอบเขตคาดการณ์ในอนาคต (Forecast Range)
        forecast_lower = None
        forecast_upper = None
        if p_row[2] is not None and p_row[5] is not None and p_row[6] is not None:
            fc = calculate_forecast_range(float(p_row[2]), p_row[4] or 5, float(p_row[5]), float(p_row[6]))
            forecast_lower = fc["lower"]
            forecast_upper = fc["upper"]
            
        p_meta = {
            "id": p_row[0],
            "target_beta": float(p_row[1]) if p_row[1] is not None else None,
            "budget": float(p_row[2]) if p_row[2] is not None else None,
            "target_amount": float(p_row[3]) if p_row[3] is not None else None,
            "duration_years": p_row[4],
            "expected_return": float(p_row[5]) if p_row[5] is not None else None,
            "portfolio_volatility": float(p_row[6]) if p_row[6] is not None else None,
            "created_at": p_row[7].isoformat() if p_row[7] is not None else None,
            "clerk_id": p_row[8],
            "success_probability": float(prob) if prob is not None else None,
            "forecast_lower": forecast_lower,
            "forecast_upper": forecast_upper,
            "name": p_row[10] if len(p_row) > 10 else "My Portfolio"
        }
        
        # 2. ดึงสัดส่วนหุ้น
        cursor.execute("""
            SELECT ticker, weight, beta, is_locked
            FROM portfolio_assets
            WHERE portfolio_id = %s;
        """, (portfolio_id,))
        asset_rows = cursor.fetchall()
        assets = []
        weights_dict = {}
        locked_list = []
        for r in asset_rows:
            is_locked = bool(r[3]) if len(r) > 3 and r[3] is not None else False
            clean_ticker = r[0].replace(".BK", "")
            if is_locked:
                locked_list.append(clean_ticker)
            assets.append({
                "Ticker": r[0],
                "Weight": float(r[1]),
                "Beta": float(r[2]) if r[2] is not None else 1.0,
                "is_locked": is_locked
            })
            weights_dict[r[0]] = float(r[1])
            
        cursor.close()
        
        # 3. รัน Backtest (จำกัดย้อนหลังสูงสุดไม่เกิน 5 ปี เพื่อความแม่นยำของข้อมูล)
        duration_num = p_meta["duration_years"] if p_meta["duration_years"] else 5
        duration_backtest = min(max(duration_num, 1), 5)
        end_date = datetime.date.today()
        start_date = end_date - timedelta(days=duration_backtest * 365)
        
        bt_engine = BacktestEngine()
        bt_results = bt_engine.run_backtest(
            weights_dict, 
            start_date.strftime("%Y-%m-%d"), 
            end_date.strftime("%Y-%m-%d")
        )
        
        return {
            "status": "success",
            "metadata": {
                "user_id": p_meta["clerk_id"],
                "target_beta": p_meta["target_beta"],
                "budget": p_meta["budget"],
                "target_amount": p_meta["target_amount"],
                "duration_years": p_meta["duration_years"],
                "created_at": p_meta["created_at"],
                "expected_return": p_meta["expected_return"],
                "portfolio_volatility": p_meta["portfolio_volatility"],
                "success_probability": p_meta["success_probability"],
                "forecast_lower": p_meta["forecast_lower"],
                "forecast_upper": p_meta["forecast_upper"],
                "name": p_meta.get("name", "My Portfolio"),
                "locked_stocks": locked_list
            },
            "portfolio": assets,
            "backtest": bt_results
        }
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail="Failed to load portfolio details")
    finally:
        if conn:
            conn.close()

# ==========================================
# ADMIN APIs
# ==========================================

def verify_admin(admin_clerk_id: str) -> bool:
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("SELECT role FROM users WHERE clerk_id = %s", (admin_clerk_id,))
        row = cursor.fetchone()
        cursor.close()
        return row is not None and row[0] == "admin"
    except Exception:
        return False
    finally:
        if conn:
            conn.close()

def require_admin(current_user: str = Depends(require_clerk_user)) -> str:
    if not verify_admin(current_user):
        raise HTTPException(status_code=403, detail="Unauthorized: Admin access required")
    return current_user

@app.get("/api/admin/users")
def get_all_users(admin_user: str = Depends(require_admin)):
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        
        cursor.execute("""
            SELECT u.clerk_id, u.created_at, u.last_login_at, COUNT(p.id) as portfolio_count, u.role
            FROM users u
            LEFT JOIN portfolios p ON u.clerk_id = p.clerk_id
            GROUP BY u.clerk_id, u.created_at, u.last_login_at, u.role
            ORDER BY u.last_login_at DESC;
        """)
        rows = cursor.fetchall()
        
        users = []
        for r in rows:
            users.append({
                "clerk_id": r[0],
                "created_at": r[1],
                "last_login_at": r[2],
                "portfolio_count": r[3],
                "role": r[4]
            })
            
        cursor.close()
        return {"status": "success", "data": users}
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

class RoleUpdateRequest(BaseModel):
    new_role: str
    admin_id: Optional[str] = None

class SyncUsersRequest(BaseModel):
    users: List[Dict[str, Any]]

class AssetRequest(BaseModel):
    ticker: str
    market_cap: int = Field(gt=0)
    is_active: bool = True

@app.post("/api/admin/users/sync")
def sync_users_data(req: SyncUsersRequest, admin_user: str = Depends(require_admin)):
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        
        for u in req.users:
            cursor.execute("""
                UPDATE users SET email = %s, full_name = %s 
                WHERE clerk_id = %s;
            """, (u.get("email"), u.get("full_name"), u.get("clerk_id")))
        
        conn.commit()
        cursor.close()
        return {"status": "success", "message": "Users synced successfully"}
    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

@app.put("/api/admin/users/{target_clerk_id}/role")
def update_user_role(target_clerk_id: str, req: RoleUpdateRequest, admin_user: str = Depends(require_admin)):
    if req.new_role not in ["user", "admin"]:
        raise HTTPException(status_code=400, detail="Invalid role")
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO users (clerk_id, role)
            VALUES (%s, %s)
            ON CONFLICT (clerk_id) 
            DO UPDATE SET role = EXCLUDED.role;
        """, (target_clerk_id, req.new_role))
        conn.commit()
        cursor.close()
        return {"status": "success", "message": f"Role updated to {req.new_role}"}
    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        print(f"❌ DB Error in update_user_role: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

# ==========================================
# 🌟 API สาธารณะสำหรับดึงข้อมูลหุ้นที่เปิดใช้งาน (Public Assets) 🌟
# ==========================================
@app.get("/api/assets")
def get_public_assets():
    """
    ดึงรายชื่อหุ้นที่เปิดใช้งาน (is_active = TRUE) จาก Database
    สำหรับหน้าสร้างพอร์ต (/plan) เพื่อให้เลือกล็อกหุ้นได้โดยไม่ต้องใช้สิทธิ์ Admin
    """
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("SELECT ticker, market_cap, sector, is_active FROM assets WHERE is_active = TRUE ORDER BY ticker ASC")
        assets = []
        for row in cursor.fetchall():
            assets.append({
                "ticker": row[0],
                "market_cap": row[1],
                "sector": row[2],
                "is_active": row[3]
            })
        cursor.close()
        conn.close()
        return {"status": "success", "data": assets}
    except Exception as e:
        print(f"⚠️ Error fetching public assets: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/admin/assets")
def get_admin_assets(admin_user: str = Depends(require_admin)):
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("SELECT ticker, market_cap, is_active FROM assets ORDER BY ticker")
        assets = []
        for row in cursor.fetchall():
            assets.append({
                "ticker": row[0],
                "market_cap": row[1],
                "is_active": row[2]
            })
        cursor.close()
        return {"status": "success", "data": assets}
    except HTTPException:
        raise
    except Exception as e:
        print(f"⚠️ Error fetching admin assets: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

@app.post("/api/admin/assets")
def add_admin_asset(req: AssetRequest, admin_user: str = Depends(require_admin)):
    clean_ticker = req.ticker.replace(".BK", "").strip().upper()
    if not clean_ticker:
        raise HTTPException(status_code=400, detail="Ticker is required")
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO assets (ticker, market_cap, is_active)
            VALUES (%s, %s, %s)
        """, (clean_ticker, req.market_cap, req.is_active))
        conn.commit()
        cursor.close()
        return {"status": "success", "message": "Asset added successfully"}
    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        if getattr(e, "pgcode", None) == "23505":
            raise HTTPException(status_code=409, detail=f"Asset '{clean_ticker}' already exists")
        print(f"⚠️ Error adding asset: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

@app.put("/api/admin/assets/{ticker}")
def update_admin_asset(ticker: str, req: AssetRequest, admin_user: str = Depends(require_admin)):
    clean_ticker = ticker.replace(".BK", "").strip().upper()
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("""
            UPDATE assets SET market_cap = %s, is_active = %s
            WHERE ticker = %s
        """, (req.market_cap, req.is_active, clean_ticker))
        if cursor.rowcount == 0:
            conn.rollback()
            cursor.close()
            raise HTTPException(status_code=404, detail=f"Asset '{clean_ticker}' not found")
        conn.commit()
        cursor.close()
        return {"status": "success", "message": "Asset updated successfully"}
    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        print(f"⚠️ Error updating asset: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

@app.delete("/api/admin/assets/{ticker}")
def delete_admin_asset(ticker: str, admin_user: str = Depends(require_admin)):
    clean_ticker = ticker.replace(".BK", "").strip().upper()
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM assets WHERE ticker = %s", (clean_ticker,))
        if cursor.rowcount == 0:
            conn.rollback()
            cursor.close()
            raise HTTPException(status_code=404, detail=f"Asset '{clean_ticker}' not found")
        conn.commit()
        cursor.close()
        return {"status": "success", "message": "Asset deleted successfully"}
    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        print(f"⚠️ Error deleting asset: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

@app.get("/api/users/{clerk_id}/role")
def get_user_role(clerk_id: str, current_user: str = Depends(require_clerk_user)):
    if clerk_id != current_user and not verify_admin(current_user):
        raise HTTPException(status_code=403, detail="Access denied")
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("SELECT role FROM users WHERE clerk_id = %s", (clerk_id,))
        row = cursor.fetchone()
        cursor.close()
        return {"status": "success", "role": row[0] if row else "user"}
    except HTTPException:
        raise
    except Exception as e:
        print(f"⚠️ Error fetching user role: {e}")
        raise HTTPException(status_code=500, detail="Database error")
    finally:
        if conn:
            conn.close()

# ==========================================
# API สำหรับดึงข้อมูลภาพรวมตลาดหน้า Landing Page
# ==========================================
# pyright: ignore [reportMissingImports, reportMissingModuleSource]
import yfinance as yf

market_highlight_cache: Dict[str, Any] = {
    "timestamp": None,
    "data": None
}

@app.get("/api/market-highlights")
def get_market_highlights():
    global market_highlight_cache
    now = datetime.datetime.now()
    
    if market_highlight_cache["timestamp"] and market_highlight_cache["data"]:
        if (now - market_highlight_cache["timestamp"]).total_seconds() < 3600:
            return {"status": "success", "data": market_highlight_cache["data"], "cached": True}
            
    tickers_info = [
        {"symbol": "DELTA.BK", "name": "Delta Electronics", "tickerSymbol": "DELTA"},
        {"symbol": "SCC.BK", "name": "Siam Cement Group", "tickerSymbol": "SCC"},
        {"symbol": "PTTEP.BK", "name": "PTT Expl. & Prod.", "tickerSymbol": "PTTEP"}
    ]
    
    end_date = now.date()
    start_date = end_date - timedelta(days=21) 
    
    result_data = []
    
    try:
        for info in tickers_info:
            df = yf.download(info["symbol"], start=start_date, end=end_date, progress=False)
            if df is None or df.empty: # type: ignore
                continue
                
            price_col = df['Adj Close'] if 'Adj Close' in df.columns else df['Close'] # type: ignore
            if isinstance(price_col, pd.DataFrame): price_col = price_col.iloc[:, 0] # type: ignore
            
            recent_data = price_col.dropna().tail(14)
            if len(recent_data) < 2:
                continue
                
            current_price = recent_data.iloc[-1]
            prev_price = recent_data.iloc[-2]
            
            change = current_price - prev_price
            pct_change = (change / prev_price) * 100
            
            chart_data = [{"date": str(date_val)[:10], "value": float(price)} for date_val, price in recent_data.items()] # type: ignore
            
            result_data.append({
                "name": info["name"],
                "tickerSymbol": info["tickerSymbol"],
                "value": round(float(current_price), 2),
                "change": round(float(change), 2),
                "percentageChange": round(float(pct_change), 2),
                "changeType": "positive" if change >= 0 else "negative",
                "chartData": chart_data
            })
            
        if result_data:
            market_highlight_cache["timestamp"] = now
            market_highlight_cache["data"] = result_data
            
        return {"status": "success", "data": result_data, "cached": False}
    except Exception as e:
        print("Error fetching market highlights:", e)
        if market_highlight_cache["data"]:
            return {"status": "success", "data": market_highlight_cache["data"], "cached": True, "error": str(e)}
        return {"status": "error", "message": str(e)}

# ==========================================
# RUN SERVER
# ==========================================
if __name__ == "__main__":
    # pyright: ignore [reportMissingImports, reportMissingModuleSource]
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)