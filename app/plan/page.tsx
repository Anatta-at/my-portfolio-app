'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { AlertCircle, X, ArrowRight, Sliders, DollarSign, Clock, CheckCircle2, Database, Calculator, Cpu, LineChart, Save } from 'lucide-react';

const stockSectors: Record<string, string> = {
  'AOT': 'Industrials', 'AWC': 'Consumer Cyclical', 'BANPU': 'Energy', 'BBL': 'Financial Services',
  'BDMS': 'Healthcare', 'BEM': 'Industrials', 'BH': 'Healthcare', 'BJC': 'Industrials',
  'BTS': 'Industrials', 'CBG': 'Consumer Defensive', 'CCET': 'Technology', 'CENTEL': 'Consumer Cyclical',
  'COM7': 'Consumer Cyclical', 'CPALL': 'Consumer Defensive', 'CPF': 'Consumer Defensive',
  'CPN': 'Real Estate', 'CRC': 'Consumer Cyclical', 'DELTA': 'Industrials', 'EGCO': 'Utilities',
  'GPSC': 'Utilities', 'GULF': 'Utilities', 'HMPRO': 'Consumer Cyclical', 'IVL': 'Basic Materials',
  'KBANK': 'Financial Services', 'KKP': 'Financial Services', 'KTB': 'Financial Services',
  'KTC': 'Financial Services', 'LH': 'Real Estate', 'MINT': 'Consumer Cyclical', 'MTC': 'Financial Services',
  'OR': 'Energy', 'OSP': 'Consumer Defensive', 'PTT': 'Energy', 'PTTEP': 'Energy',
  'PTTGC': 'Basic Materials', 'RATCH': 'Utilities', 'SAWAD': 'Financial Services', 'SCB': 'Financial Services',
  'SCC': 'Industrials', 'SCGP': 'Consumer Cyclical', 'TCAP': 'Financial Services', 'TIDLOR': 'Financial Services',
  'TISCO': 'Financial Services', 'TLI': 'Financial Services', 'TOP': 'Energy', 'TRUE': 'Communication Services',
  'TTB': 'Financial Services', 'TU': 'Consumer Defensive', 'WHA': 'Real Estate', 'ADVANC': 'Communication Services'
};

export default function PlanPage() {
  const router = useRouter();
  const { userId, getToken } = useAuth();

  const [isLoading, setIsLoading] = useState(false);
  // ✅ เพิ่มใหม่: Toast Notification state
  // ก่อน: ใช้ alert() บราวเซอร์ดีไอเล็กที่บล็อก UI และดูไม่สวย
  // หลัง: ใช้ Toast component ที่สวยงามและไม่บล็อก UI
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' } | null>(null);
  // ✅ เพิ่มใหม่: Progress Steps state ขณะรอ GA
  // ก่อน: ไม่มี ผู้ใช้เห็นแค่ spinner สีเขียว ไม่รู้ว่าระบบทำอะไร
  // หลัง: แสดงขั้นตอนที่ระบบกำลังทำ (ดึงข้อมูล, BL, GA, Backtest)
  const [loadingStep, setLoadingStep] = useState(0);
  const loadingSteps = [
    { label: 'กำลังดึงข้อมูลหุ้น SET50...', icon: Database },
    { label: 'Black-Litterman กำลังคำนวณผลตอบแทน...', icon: Calculator },
    { label: 'Genetic Algorithm กำลังหาพอร์ตที่ดีที่สุด...', icon: Cpu },
    { label: 'Backtesting เปรียบเทียบกับ SET50...', icon: LineChart },
    { label: 'กำลังบันทึกผลลัพธ์...', icon: Save },
  ];

  const [mainTab, setMainTab] = useState<'template' | 'custom'>('template');
  const [selectedTemplate, setSelectedTemplate] = useState<string | null>(null);
  const [templateBudget, setTemplateBudget] = useState('');
  const [templateDuration, setTemplateDuration] = useState('5');
  type CalcMode = 'normal' | 'find_duration' | 'find_budget';
  const [calcMode, setCalcMode] = useState<CalcMode>('normal');
  const [numStocks, setNumStocks] = useState('5');
  const [maxWeight, setMaxWeight] = useState(40);
  const [availableStocks, setAvailableStocks] = useState<string[]>([]);
  const [lockedStocks, setLockedStocks] = useState<string[]>([]);
  const [stockSearch, setStockSearch] = useState('');
  const [selectedSectors, setSelectedSectors] = useState<string[]>([]);

  // 🌟 State สำหรับมุมมองของนักลงทุน (Investor Views - Black-Litterman)
  const [investorViews, setInvestorViews] = useState<Record<string, number>>({});
  const [viewStock, setViewStock] = useState('');
  const [viewReturn, setViewReturn] = useState('');

  const handleAddView = () => {
    if (!viewStock) {
      setToast({ message: 'กรุณาเลือกหุ้นที่ต้องการกำหนดมุมมอง', type: 'error' });
      return;
    }
    const retNum = parseFloat(viewReturn);
    if (isNaN(retNum)) {
      setToast({ message: 'กรุณากรอกผลตอบแทนคาดหวังเป็นตัวเลข เช่น 15 หรือ -5', type: 'error' });
      return;
    }
    setInvestorViews(prev => ({ ...prev, [viewStock]: retNum }));
    setViewStock('');
    setViewReturn('');
    setToast({ message: `เพิ่มมุมมอง ${viewStock}: ${retNum > 0 ? '+' : ''}${retNum}% สำเร็จ`, type: 'success' });
    setTimeout(() => setToast(null), 2500);
  };

  const handleRemoveView = (stock: string) => {
    setInvestorViews(prev => {
      const next = { ...prev };
      delete next[stock];
      return next;
    });
  };

  const availableSectors = [
    { id: 'Energy', label: 'พลังงาน' },
    { id: 'Financial Services', label: 'ธนาคาร/การเงิน' },
    { id: 'Industrials', label: 'อุตสาหกรรม' },
    { id: 'Healthcare', label: 'การแพทย์' },
    { id: 'Consumer Defensive', label: 'สินค้าจำเป็น' },
    { id: 'Consumer Cyclical', label: 'สินค้าฟุ่มเฟือย' },
    { id: 'Utilities', label: 'สาธารณูปโภค' },
    { id: 'Real Estate', label: 'อสังหาฯ' },
    { id: 'Communication Services', label: 'สื่อสาร' },
    { id: 'Technology', label: 'เทคโนโลยี' },
    { id: 'Basic Materials', label: 'วัสดุอุตสาหกรรม' }
  ];

  useEffect(() => {
    fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'}/api/assets`)
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(data => {
        if (data.status === 'success' && Array.isArray(data.data) && data.data.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          setAvailableStocks(data.data.filter((a: any) => a.is_active).map((a: any) => a.ticker.replace('.BK', '')));
        } else {
          setAvailableStocks(Object.keys(stockSectors));
        }
      })
      .catch(err => {
        console.warn("Failed to fetch assets from DB, using fallback SET50:", err);
        setAvailableStocks(Object.keys(stockSectors));
      });
  }, []);

  const [formData, setFormData] = useState({
    portfolioName: '',
    initialAmount: '',
    targetAmount: '',
    duration: '',
    riskLevel: 'medium',
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('edit') === 'true') {
        setMainTab('custom');
        setFormData(prev => ({
          ...prev,
          portfolioName: params.get('name') || prev.portfolioName,
          initialAmount: params.get('budget') || prev.initialAmount,
          targetAmount: params.get('target') || prev.targetAmount,
          duration: params.get('duration') || prev.duration,
        }));
        if (params.get('stocks')) setNumStocks(params.get('stocks') as string);
        if (params.get('locked')) {
          const lockedParam = params.get('locked');
          if (lockedParam) {
            const parsedLocked = lockedParam.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
            setLockedStocks(parsedLocked);
          }
        }
        
        // Also show a toast indicating we are in edit mode
        setToast({ message: 'โหลดข้อมูลพอร์ตเดิมเรียบร้อยแล้ว', type: 'success' });
        setTimeout(() => setToast(null), 3000);
      }
    }
  }, []);

  const [errors, setErrors] = useState({
    portfolioName: '',
    initialAmount: '',
    targetAmount: '',
    duration: '',
    numStocks: '',
  });

  const formatNumber = (value: string) => {
    const numberOnly = value.replace(/[^0-9]/g, '');
    return numberOnly.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  };

  const getRawNumber = (value: string) => {
    return value.replace(/,/g, '');
  };

  const validateForm = () => {
    let isValid = true;
    const newErrors = { portfolioName: '', initialAmount: '', targetAmount: '', duration: '', numStocks: '' };

    if (!formData.portfolioName.trim()) {
      newErrors.portfolioName = 'กรุณาระบุชื่อพอร์ตการลงทุน'; isValid = false;
    }
    if (calcMode !== 'find_budget') {
      if (!formData.initialAmount) {
        newErrors.initialAmount = 'กรุณาระบุเงินลงทุนเริ่มต้น'; isValid = false;
      } else if (Number(getRawNumber(formData.initialAmount)) <= 0) {
        newErrors.initialAmount = 'เงินลงทุนต้องมากกว่า 0 บาท'; isValid = false;
      }
    }
    if (calcMode !== 'find_duration') {
      if (!formData.duration) {
        newErrors.duration = 'กรุณาระบุระยะเวลาลงทุน'; isValid = false;
      } else if (Number(formData.duration) <= 0) {
        newErrors.duration = 'ระยะเวลาลงทุนต้องมากกว่า 0 ปี'; isValid = false;
      }
    }
    if (calcMode !== 'normal') {
      if (!formData.targetAmount) {
        newErrors.targetAmount = 'กรุณาระบุเป้าหมายเงินเก็บ'; isValid = false;
      }
    }
    if (calcMode === 'find_duration') {
      const p = Number(getRawNumber(formData.initialAmount || '0'));
      const t = Number(getRawNumber(formData.targetAmount || '0'));
      if (p > 0 && t <= p) {
        newErrors.targetAmount = 'เป้าหมายต้องมากกว่าเงินลงทุนเริ่มต้น'; isValid = false;
      }
    }
    if (!numStocks || Number(numStocks) < 3) {
      newErrors.numStocks = 'ต้องระบุอย่างน้อย 3 ตัว'; isValid = false;
    } else if (Number(numStocks) > 50) {
      newErrors.numStocks = 'ระบุได้สูงสุด 50 ตัว'; isValid = false;
    } else if (lockedStocks.length > Number(numStocks)) {
      newErrors.numStocks = `ล็อกหุ้นได้ไม่เกิน ${numStocks} ตัว`; isValid = false;
    }
    setErrors(newErrors);
    return isValid;
  };

  const expectedReturn = formData.riskLevel === 'low' ? 0.05 : formData.riskLevel === 'medium' ? 0.08 : 0.12;

  const getCalculatedDuration = () => {
    if (calcMode === 'find_duration' && formData.initialAmount && formData.targetAmount) {
      const p = Number(getRawNumber(formData.initialAmount));
      const t = Number(getRawNumber(formData.targetAmount));
      if (p > 0 && t > p) {
        return Math.ceil(Math.log(t / p) / Math.log(1 + expectedReturn));
      }
    }
    return formData.duration;
  };

  const getCalculatedBudget = () => {
    if (calcMode === 'find_budget' && formData.duration && formData.targetAmount) {
      const t = Number(getRawNumber(formData.targetAmount));
      const d = Number(getRawNumber(formData.duration));
      if (t > 0 && d > 0) {
        return Math.ceil(t / Math.pow(1 + expectedReturn, d));
      }
    }
    return formData.initialAmount;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) {
      // ✅ แก้ไข: เปลี่ยนจาก alert() เป็น Toast notification
      // ก่อน: alert("กรุณาเข้าสู่ระบบก่อน...") บล็อกหน้าจอและดูไม่เป็น professional
      // หลัง: Toast แสดงทันทีโดยไม่บล็อกการใช้งานของ UI
      setToast({ message: 'กรุณาเข้าสู่ระบบก่อนสร้างแผนการลงทุน', type: 'error' });
      setTimeout(() => router.push('/login'), 2000);
      return;
    }
    if (validateForm()) {
      setIsLoading(true);
      setLoadingStep(0);
      const calcDuration = getCalculatedDuration();
      const finalDuration = Math.max(1, Number(calcDuration || 1));
      const calcBudget = getCalculatedBudget();
      const finalBudget = Math.max(1, Number(getRawNumber(String(calcBudget || '100000'))));
      const finalTarget = formData.targetAmount ? Number(getRawNumber(formData.targetAmount)) : null;
      const cleanData = { ...formData, initialAmount: finalBudget, targetAmount: finalTarget, duration: finalDuration, numStocks: Number(numStocks) };
      let targetBeta = 1.0;
      if (formData.riskLevel === 'low') targetBeta = 0.8;
      if (formData.riskLevel === 'medium') targetBeta = 1.0;
      if (formData.riskLevel === 'high') targetBeta = 1.2;
      const endDate = new Date();
      const startDate = new Date();
      // จำกัดช่วงเวลา Historical Backtest สูงสุดไม่เกิน 5 ปี เพื่อความแม่นยำของข้อมูลและไม่เกิด Visual Distortion
      const backtestYears = Math.min(Math.max(finalDuration, 1), 5);
      startDate.setFullYear(endDate.getFullYear() - backtestYears);
      try {
        // ✅ เดิน Progress Steps อย่างต่อเนื่องและนุ่มนวล
        setLoadingStep(1);
        const progressTimer = setInterval(() => {
          setLoadingStep(prev => (prev < 4 ? prev + 1 : prev));
        }, 1200);

        const token = await getToken();
        const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'}/api/optimize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({
            user_id: userId, portfolio_name: formData.portfolioName, target_beta: targetBeta, max_stocks: Number(numStocks),
            max_weight_per_asset: maxWeight / 100,
            start_date: startDate.toISOString().split('T')[0], end_date: endDate.toISOString().split('T')[0],
            locked_stocks: lockedStocks, budget: finalBudget, target_amount: finalTarget, duration_years: finalDuration,
            sectors: selectedSectors.length > 0 ? selectedSectors : undefined,
            user_custom_views: Object.keys(investorViews).length > 0 ? investorViews : undefined
          })
        });
        clearInterval(progressTimer);
        setLoadingStep(4);
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          const errDetail = data?.message || (typeof data?.detail === 'string' ? data.detail : null) || 'การตอบสนองจากเซิร์ฟเวอร์ผิดพลาด';
          throw new Error(errDetail);
        }
        setLoadingStep(5);
        await new Promise(r => setTimeout(r, 400));
        if (data && data.status === 'success') {
          localStorage.setItem('userPlan', JSON.stringify(cleanData));
          localStorage.setItem('portfolioResult', JSON.stringify(data));
          window.location.href = `/dashboard/${data.portfolio_id}`;
          return;
        } else {
          setToast({ message: 'เกิดข้อผิดพลาด: ' + (data?.detail || data?.message || 'Unknown error'), type: 'error' });
        }
      } catch (error: unknown) {
        console.error("API Error:", error);
        const msg = error instanceof Error ? error.message : 'ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์ประมวลผลได้';
        setToast({ message: msg, type: 'error' });
      } finally {
        setIsLoading(false);
        setLoadingStep(0);
      }
    }
  };

  const handleChange = (field: string, value: string) => {
    if (field === 'portfolioName') {
      setFormData({ ...formData, [field]: value });
      if (errors[field as keyof typeof errors]) setErrors({ ...errors, [field]: '' });
      return;
    }
    const formattedValue = formatNumber(value);
    setFormData({ ...formData, [field]: formattedValue });
    if (errors[field as keyof typeof errors]) setErrors({ ...errors, [field]: '' });
  };

  const riskLabels: Record<string, { label: string; desc: string; beta: string }> = {
    low: { label: 'ความเสี่ยงต่ำ', desc: 'ปลอดภัย เงินต้นอยู่ครบ', beta: 'β < 1' },
    medium: { label: 'ความเสี่ยงปานกลาง', desc: 'เติบโตสมดุล', beta: 'β ≈ 1' },
    high: { label: 'ความเสี่ยงสูง', desc: 'เน้นกำไรสูงสุด', beta: 'β > 1' },
  };

  const templates = [
    {
      id: 'conservative',
      name: 'พอร์ตความมั่นคง',
      desc: 'เน้นรักษาเงินต้น ลงทุนในหุ้นขนาดใหญ่ที่มีความมั่นคงและปันผลสม่ำเสมอ',
      beta: 0.8,
      return: 0.06,
      volatility: 0.10,
      color: 'bg-emerald-500',
      bgColor: 'bg-emerald-50 dark:bg-emerald-500/10',
      borderColor: 'border-emerald-200 dark:border-emerald-800',
      textColor: 'text-emerald-700 dark:text-emerald-400',
      stocks: [
        { Ticker: 'BBL.BK', Weight: 0.30, Beta: 0.7 },
        { Ticker: 'ADVANC.BK', Weight: 0.30, Beta: 0.8 },
        { Ticker: 'PTT.BK', Weight: 0.20, Beta: 0.9 },
        { Ticker: 'SCC.BK', Weight: 0.20, Beta: 0.9 }
      ]
    },
    {
      id: 'moderate',
      name: 'พอร์ตสมดุล',
      desc: 'กระจายความเสี่ยงอย่างสมดุล ผสมผสานหุ้นปันผลและหุ้นเติบโต',
      beta: 1.0,
      return: 0.08,
      volatility: 0.15,
      color: 'bg-amber-500',
      bgColor: 'bg-amber-50 dark:bg-amber-500/10',
      borderColor: 'border-amber-200 dark:border-amber-800',
      textColor: 'text-amber-700 dark:text-amber-400',
      stocks: [
        { Ticker: 'AOT.BK', Weight: 0.30, Beta: 1.1 },
        { Ticker: 'CPALL.BK', Weight: 0.20, Beta: 1.0 },
        { Ticker: 'BDMS.BK', Weight: 0.20, Beta: 0.8 },
        { Ticker: 'GULF.BK', Weight: 0.20, Beta: 1.1 },
        { Ticker: 'KBANK.BK', Weight: 0.10, Beta: 1.0 }
      ]
    },
    {
      id: 'aggressive',
      name: 'พอร์ตเติบโตสูง',
      desc: 'เน้นสร้างผลตอบแทนระยะยาว รับความผันผวนได้สูง ลงทุนในหุ้นเติบโต',
      beta: 1.2,
      return: 0.12,
      volatility: 0.22,
      color: 'bg-rose-500',
      bgColor: 'bg-rose-50 dark:bg-rose-500/10',
      borderColor: 'border-rose-200 dark:border-rose-800',
      textColor: 'text-rose-700 dark:text-rose-400',
      stocks: [
        { Ticker: 'DELTA.BK', Weight: 0.30, Beta: 1.5 },
        { Ticker: 'EA.BK', Weight: 0.20, Beta: 1.4 },
        { Ticker: 'MTC.BK', Weight: 0.20, Beta: 1.2 },
        { Ticker: 'KCE.BK', Weight: 0.20, Beta: 1.3 },
        { Ticker: 'JMT.BK', Weight: 0.10, Beta: 1.2 }
      ]
    }
  ];

  const handleTemplateSubmit = async (templateId: string) => {
    if (!userId) {
      setToast({ message: 'กรุณาเข้าสู่ระบบก่อนสร้างแผนการลงทุน', type: 'error' });
      setTimeout(() => router.push('/login'), 2000);
      return;
    }
    const template = templates.find(t => t.id === templateId);
    if (!template) return;

    const budgetRaw = Number(getRawNumber(templateBudget));
    if (budgetRaw <= 0) {
      setToast({ message: 'กรุณาระบุเงินลงทุนให้ถูกต้อง (มากกว่า 0 บาท)', type: 'error' });
      return;
    }
    const durationNum = Number(templateDuration);
    if (!durationNum || durationNum <= 0) {
      setToast({ message: 'กรุณาระบุระยะเวลาลงทุนให้ถูกต้อง (มากกว่า 0 ปี)', type: 'error' });
      return;
    }

    setIsLoading(true);
    try {
      const token = await getToken();
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'}/api/portfolios/template`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          user_id: userId,
          portfolio_name: template.name,
          target_beta: template.beta,
          budget: budgetRaw,
          target_amount: null,
          duration_years: Number(templateDuration) || 5,
          expected_return: template.return,
          portfolio_volatility: template.volatility,
          portfolio_data: template.stocks
        })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const errDetail = data?.message || (typeof data?.detail === 'string' ? data.detail : null) || 'การตอบสนองจากเซิร์ฟเวอร์ผิดพลาด';
        throw new Error(errDetail);
      }
      if (data && data.status === 'success') {
        router.push(`/dashboard/${data.portfolio_id}`);
      } else {
        setToast({ message: 'เกิดข้อผิดพลาดในการบันทึก: ' + (data?.detail || data?.message || 'Unknown error'), type: 'error' });
      }
    } catch (error: unknown) {
      console.error("API Error:", error);
      const msg = error instanceof Error ? error.message : 'ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์ประมวลผลได้';
      setToast({ message: msg, type: 'error' });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#FAFAF8] dark:bg-[#111110] py-12 px-4 sm:px-6 lg:px-8 selection:bg-amber-100 selection:text-amber-900">
      <div className="max-w-6xl mx-auto">

        {/* ✅ Toast Notification Component — แทน alert() */}
        {toast && (
          <div className={`fixed top-20 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border max-w-sm animate-in slide-in-from-right ${
            toast.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/80 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
              : 'bg-green-50 dark:bg-green-950/80 border-green-200 dark:border-green-800 text-green-800 dark:text-green-200'
          }`}>
            {toast.type === 'error' ? <AlertCircle className="w-4 h-4 flex-shrink-0" /> : <CheckCircle2 className="w-4 h-4 flex-shrink-0" />}
            <p className="text-sm font-medium flex-1">{toast.message}</p>
            <button onClick={() => setToast(null)} className="opacity-60 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ✅ Loading Progress Modal — แสดงการคำนวณระหว่างรอ GA */}
        {isLoading && (
          <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm flex items-center justify-center">
            <div className="bg-white dark:bg-stone-900 rounded-2xl shadow-2xl p-8 max-w-sm w-full mx-4">
              <div className="text-center mb-6">
                <div className="w-12 h-12 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                <h3 className="text-lg font-bold text-stone-900 dark:text-stone-100">AI กำลังประมวลผล...</h3>
                <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">อาจใช้เวลา 30-90 วินาที</p>
              </div>
              <div className="space-y-2">
                {loadingSteps.map((step, index) => {
                  const Icon = step.icon;
                  return (
                  <div key={index} className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all ${
                    index + 1 < loadingStep ? 'text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-950/30' :
                    index + 1 === loadingStep ? 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 font-medium' :
                    'text-stone-400 dark:text-stone-600'
                  }`}>
                    {index + 1 < loadingStep ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> :
                     index + 1 === loadingStep ? <div className="w-4 h-4 border-2 border-amber-500 border-t-transparent rounded-full animate-spin flex-shrink-0" /> :
                     <div className="w-4 h-4 rounded-full border-2 border-stone-300 dark:border-stone-700 flex-shrink-0" />}
                    <div className="flex items-center gap-2">
                      <Icon className="w-4 h-4" />
                      {step.label}
                    </div>
                  </div>
                )})}
              </div>
            </div>
          </div>
        )}

        <div className="mb-10">
          <h1 className="text-3xl font-black text-stone-900 dark:text-stone-100 tracking-tight">สร้างแผนลงทุน</h1>
          <p className="mt-2 text-stone-500 dark:text-stone-400 text-sm">กำหนดเป้าหมาย แล้วให้ AI ออกแบบพอร์ตที่ดีที่สุดให้คุณ</p>
        </div>

        <div className="mb-8 border-b border-stone-200 dark:border-stone-800 flex gap-6 sm:gap-10">
          <button
            onClick={() => setMainTab('template')}
            className={`pb-4 border-b-2 font-bold text-sm sm:text-base transition-colors ${mainTab === 'template' ? 'border-amber-500 text-stone-900 dark:text-stone-100' : 'border-transparent text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'
              }`}
          >
            พอร์ตสำเร็จรูป (แนะนำ)
          </button>
          <button
            onClick={() => setMainTab('custom')}
            className={`pb-4 border-b-2 font-bold text-sm sm:text-base transition-colors ${mainTab === 'custom' ? 'border-amber-500 text-stone-900 dark:text-stone-100' : 'border-transparent text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'
              }`}
          >
            จัดพอร์ตด้วย AI (กำหนดเอง)
          </button>
        </div>

        {mainTab === 'template' && (
          <div className="space-y-6">
            <p className="text-stone-500 dark:text-stone-400 text-sm">เลือกแผนการลงทุนที่เหมาะกับคุณ กรอกเงินลงทุนแล้วเริ่มได้เลย</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {templates.map(t => (
                <div key={t.id} className={`bg-white dark:bg-[#1A1A19] border rounded-xl overflow-hidden shadow-sm hover:shadow-md transition-shadow ${selectedTemplate === t.id ? t.borderColor + ' ring-2 ring-amber-500/20' : 'border-stone-200 dark:border-stone-800'}`}>
                  <div className={`px-5 py-4 ${t.bgColor} border-b ${t.borderColor} flex justify-between items-center cursor-pointer`} onClick={() => setSelectedTemplate(t.id)}>
                    <h3 className={`font-black text-lg ${t.textColor}`}>{t.name}</h3>
                    <div className="bg-white dark:bg-[#111110] text-xs px-2 py-1 rounded shadow-sm font-bold border border-stone-200 dark:border-stone-700">Beta {t.beta}</div>
                  </div>
                  <div className="p-5 space-y-4">
                    <p className="text-sm text-stone-500 dark:text-stone-400 min-h-[40px]">{t.desc}</p>
                    <div className="flex justify-between items-center text-sm border-t border-stone-100 dark:border-stone-800 pt-3">
                      <span className="text-stone-500">ผลตอบแทนคาดหวัง</span>
                      <span className="font-bold text-emerald-600">~{(t.return * 100).toFixed(0)}% / ปี</span>
                    </div>
                    <div className="flex justify-between items-center text-sm">
                      <span className="text-stone-500">ความผันผวน</span>
                      <span className="font-bold text-stone-700 dark:text-stone-300">{(t.volatility * 100).toFixed(0)}%</span>
                    </div>

                    <div className="pt-4 mt-2">
                      {selectedTemplate === t.id ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-bold text-stone-700 dark:text-stone-300 mb-1.5 uppercase tracking-wider">เงินลงทุนตั้งต้น (บาท)</label>
                              <input
                                type="text"
                                value={templateBudget}
                                onChange={(e) => setTemplateBudget(formatNumber(e.target.value))}
                                placeholder="เช่น 10,000"
                                className="w-full px-4 py-2 bg-stone-50 dark:bg-[#111110] border border-stone-200 dark:border-stone-700 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none transition-shadow text-stone-900 dark:text-stone-100 text-sm"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-bold text-stone-700 dark:text-stone-300 mb-1.5 uppercase tracking-wider">ระยะเวลา (ปี)</label>
                              <input
                                type="number" min="1"
                                value={templateDuration}
                                onChange={(e) => setTemplateDuration(e.target.value)}
                                placeholder="5"
                                className="w-full px-4 py-2 bg-stone-50 dark:bg-[#111110] border border-stone-200 dark:border-stone-700 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none transition-shadow text-stone-900 dark:text-stone-100 text-sm"
                              />
                            </div>
                          </div>
                          <button
                            onClick={() => handleTemplateSubmit(t.id)}
                            disabled={isLoading || !templateBudget || !templateDuration}
                            className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg transition-colors flex justify-center items-center disabled:opacity-50 mt-2"
                          >
                            {isLoading ? 'กำลังประมวลผล...' : 'ยืนยันและสร้างพอร์ต'}
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setSelectedTemplate(t.id)}
                          className="w-full py-2.5 bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 text-stone-700 dark:text-stone-300 font-bold rounded-lg transition-colors"
                        >
                          เลือกพอร์ตนี้
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {mainTab === 'custom' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">

            {/* Sidebar — Summary Panel */}
            <div className="lg:col-span-1 order-2 lg:order-1">
              <div className="lg:sticky lg:top-20 space-y-4">

                <div className="bg-white dark:bg-[#1A1A19] rounded-lg border border-stone-200 dark:border-stone-800 p-5">
                  <div className="text-xs font-bold text-stone-400 uppercase tracking-wider mb-4">สรุปแผน</div>
                  <div className="space-y-3">
                    <div className="flex justify-between text-sm">
                      <span className="text-stone-500">ชื่อพอร์ต</span>
                      <span className="font-semibold text-stone-900 dark:text-stone-100 truncate ml-2 max-w-[140px]">{formData.portfolioName || '—'}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-stone-500">เงินลงทุน</span>
                      <span className="font-semibold text-stone-900 dark:text-stone-100">
                        {calcMode === 'find_budget' ? (getCalculatedBudget() ? `฿${formatNumber(String(getCalculatedBudget()))}` : '—') : (formData.initialAmount ? `฿${formData.initialAmount}` : '—')}
                      </span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-stone-500">ระยะเวลา</span>
                      <span className="font-semibold text-stone-900 dark:text-stone-100">
                        {calcMode === 'find_duration' ? (getCalculatedDuration() ? `${getCalculatedDuration()} ปี` : '—') : (formData.duration ? `${formData.duration} ปี` : '—')}
                      </span>
                    </div>
                    <div className="border-t border-stone-100 dark:border-stone-800 pt-3 flex justify-between text-sm">
                      <span className="text-stone-500">ความเสี่ยง</span>
                      <span className="font-bold text-stone-900 dark:text-stone-100">{riskLabels[formData.riskLevel].label}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-stone-500">จำนวนหุ้น</span>
                      <span className="font-semibold text-stone-900 dark:text-stone-100">{numStocks} ตัว</span>
                    </div>
                    {lockedStocks.length > 0 && (
                      <div className="border-t border-stone-100 dark:border-stone-800 pt-3">
                        <span className="text-stone-500 text-sm">ล็อกหุ้น:</span>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {lockedStocks.map(s => (
                            <span key={s} className="text-xs px-2 py-0.5 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 rounded font-semibold">{s}</span>
                          ))}
                        </div>
                      </div>
                    )}
                    {selectedSectors.length > 0 && (
                      <div className="border-t border-stone-100 dark:border-stone-800 pt-3">
                        <span className="text-stone-500 text-sm">หมวดหมู่:</span>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {selectedSectors.map(s => {
                            const secLabel = availableSectors.find(a => a.id === s)?.label;
                            return (
                              <span key={s} className="text-[10px] px-1.5 py-0.5 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400 rounded font-semibold">{secLabel}</span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-amber-600 dark:bg-amber-600 rounded-lg p-5 text-white">
                  <div className="text-xs font-bold text-amber-200 uppercase tracking-wider mb-2">โหมดคำนวณ</div>
                  <div className="text-sm font-semibold">
                    {calcMode === 'normal' && 'กำหนดเองทั้งหมด'}
                    {calcMode === 'find_budget' && 'AI คำนวณเงินลงทุนตั้งต้น'}
                    {calcMode === 'find_duration' && 'AI คำนวณระยะเวลา'}
                  </div>
                </div>

              </div>
            </div>

            {/* Form Panel */}
            <div className="lg:col-span-2 order-1 lg:order-2">
              <div className="bg-white dark:bg-[#1A1A19] rounded-lg border border-stone-200 dark:border-stone-800 p-6 sm:p-8">

                {/* Mode Selector */}
                <div className="mb-8 flex flex-wrap gap-2">
                  {[
                    { mode: 'normal' as CalcMode, icon: Sliders, label: 'กำหนดเอง' },
                    { mode: 'find_budget' as CalcMode, icon: DollarSign, label: 'หาเงินลงทุน' },
                    { mode: 'find_duration' as CalcMode, icon: Clock, label: 'หาระยะเวลา' },
                  ].map(({ mode, icon: Icon, label }) => (
                    <button
                      key={mode} type="button"
                      onClick={() => { setCalcMode(mode); setErrors({ ...errors, initialAmount: '', duration: '', targetAmount: '' }); }}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold transition-all ${calcMode === mode ? 'bg-amber-600 dark:bg-amber-600 text-white dark:text-white' : 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400 hover:bg-stone-200 dark:hover:bg-stone-700'}`}
                    >
                      <Icon className="w-3.5 h-3.5" /> {label}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleSubmit} className="space-y-6" noValidate>

                  {/* ชื่อพอร์ต */}
                  <div>
                    <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300 mb-1.5">ชื่อพอร์ตการลงทุน</label>
                    <input type="text" className={`w-full px-4 py-2.5 rounded-lg border text-sm transition-all outline-none bg-[#FAFAF8] dark:bg-[#111110] text-stone-900 dark:text-stone-100 ${errors.portfolioName ? 'border-red-400 focus:ring-2 focus:ring-red-200' : 'border-stone-200 dark:border-stone-700 focus:ring-2 focus:ring-amber-200 dark:focus:ring-amber-800 focus:border-amber-400'}`}
                      placeholder="เช่น กองทุนเกษียณอายุ" value={formData.portfolioName} onChange={(e) => handleChange('portfolioName', e.target.value)} disabled={isLoading}
                    />
                    {errors.portfolioName && <p className="mt-1 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> {errors.portfolioName}</p>}
                  </div>

                  {/* เงินลงทุน */}
                  <div>
                    <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                      เงินลงทุนเริ่มต้น (฿) {calcMode === 'find_budget' && <span className="text-amber-600 text-xs ml-1">AI คำนวณ</span>}
                    </label>
                    <input type="text" inputMode="numeric"
                      className={`w-full px-4 py-2.5 rounded-lg border text-sm transition-all outline-none bg-[#FAFAF8] dark:bg-[#111110] text-stone-900 dark:text-stone-100 ${errors.initialAmount ? 'border-red-400' : 'border-stone-200 dark:border-stone-700 focus:ring-2 focus:ring-amber-200 dark:focus:ring-amber-800 focus:border-amber-400'} ${calcMode === 'find_budget' ? 'bg-amber-50 dark:bg-amber-900/10 font-bold text-amber-700 dark:text-amber-400' : ''}`}
                      placeholder="เช่น 100,000"
                      value={calcMode === 'find_budget' ? (getCalculatedBudget() ? formatNumber(String(getCalculatedBudget())) : '') : formData.initialAmount}
                      onChange={(e) => handleChange('initialAmount', e.target.value)} disabled={isLoading || calcMode === 'find_budget'}
                    />
                    {errors.initialAmount && <p className="mt-1 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> {errors.initialAmount}</p>}
                  </div>

                  {/* เป้าหมาย */}
                  <div>
                    <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300 mb-1.5">เป้าหมายเงินเก็บ (฿)</label>
                    <input type="text" inputMode="numeric"
                      className={`w-full px-4 py-2.5 rounded-lg border text-sm transition-all outline-none bg-[#FAFAF8] dark:bg-[#111110] text-stone-900 dark:text-stone-100 ${errors.targetAmount ? 'border-red-400' : 'border-stone-200 dark:border-stone-700 focus:ring-2 focus:ring-amber-200 dark:focus:ring-amber-800 focus:border-amber-400'}`}
                      placeholder="เช่น 150,000" value={formData.targetAmount} onChange={(e) => handleChange('targetAmount', e.target.value)} disabled={isLoading}
                    />
                    {errors.targetAmount && <p className="mt-1 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> {errors.targetAmount}</p>}
                  </div>



                  <div className="grid grid-cols-2 gap-4">
                    {/* ระยะเวลา */}
                    <div>
                      <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                        ระยะเวลา (ปี) {calcMode === 'find_duration' && <span className="text-amber-600 text-xs ml-1">AI คำนวณ</span>}
                      </label>
                      <input type="number" min="1" maxLength={2}
                        className={`w-full px-4 py-2.5 rounded-lg border text-sm transition-all outline-none bg-[#FAFAF8] dark:bg-[#111110] text-stone-900 dark:text-stone-100 ${errors.duration ? 'border-red-400' : 'border-stone-200 dark:border-stone-700 focus:ring-2 focus:ring-amber-200 dark:focus:ring-amber-800 focus:border-amber-400'} ${calcMode === 'find_duration' ? 'bg-amber-50 dark:bg-amber-900/10 font-bold text-amber-700 dark:text-amber-400' : ''}`}
                        placeholder="เช่น 5" value={calcMode === 'find_duration' ? (getCalculatedDuration() || '') : formData.duration} onChange={(e) => handleChange('duration', e.target.value)} disabled={isLoading || calcMode === 'find_duration'}
                      />
                      {errors.duration && <p className="mt-1 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> {errors.duration}</p>}
                    </div>
                    {/* จำนวนหุ้น */}
                    <div>
                      <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300 mb-1.5">จำนวนหุ้น (ขั้นต่ำ 3)</label>
                      <input type="number" min="3"
                        className={`w-full px-4 py-2.5 rounded-lg border text-sm transition-all outline-none bg-[#FAFAF8] dark:bg-[#111110] text-stone-900 dark:text-stone-100 ${errors.numStocks ? 'border-red-400' : 'border-stone-200 dark:border-stone-700 focus:ring-2 focus:ring-amber-200 dark:focus:ring-amber-800 focus:border-amber-400'}`}
                        placeholder="5" value={numStocks} onChange={(e) => setNumStocks(e.target.value)} disabled={isLoading}
                      />
                      {errors.numStocks && <p className="mt-1 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> {errors.numStocks}</p>}
                    </div>
                  </div>

                  {/* ตั้งค่าขั้นสูง: จำกัดน้ำหนักสูงสุด */}
                  <div className="pt-1">
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300">
                        <span className="flex items-center gap-1.5">
                          ตั้งค่าขั้นสูง: สัดส่วนสูงสุดต่อหุ้น
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-400 border border-stone-200 dark:border-stone-700">Diversification</span>
                        </span>
                      </label>
                      <span className="text-sm font-bold text-amber-600 dark:text-amber-500">{maxWeight}%</span>
                    </div>
                    <input type="range" min="20" max="100" step="5"
                      className="w-full accent-amber-500 cursor-pointer"
                      value={maxWeight} onChange={(e) => setMaxWeight(Number(e.target.value))} disabled={isLoading}
                    />
                    <div className="flex justify-between text-[10px] text-stone-400 dark:text-stone-500 mt-1 font-medium">
                      <span>กระจายความเสี่ยง (20%)</span>
                      <span>เทหมดหน้าตัก (100%)</span>
                    </div>
                  </div>

                  {/* หมวดหมู่ (Sectors) */}
                  <div className="pt-2">
                    <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300 mb-2">
                      หมวดหมู่หุ้นที่สนใจ <span className="text-stone-400 font-normal">(ไม่บังคับ, ค่าเริ่มต้นคือทั้งหมด)</span>
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {availableSectors.map(sector => (
                        <button
                          key={sector.id}
                          type="button"
                          onClick={() => {
                            if (selectedSectors.includes(sector.id)) {
                              setSelectedSectors(selectedSectors.filter(s => s !== sector.id));
                            } else {
                              setSelectedSectors([...selectedSectors, sector.id]);
                            }
                          }}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all border ${selectedSectors.includes(sector.id)
                            ? 'bg-indigo-50 border-indigo-200 text-indigo-700 dark:bg-indigo-500/20 dark:border-indigo-500/30 dark:text-indigo-300'
                            : 'bg-white border-stone-200 text-stone-500 hover:border-stone-300 hover:text-stone-700 dark:bg-[#1A1A19] dark:border-stone-700 dark:text-stone-400 dark:hover:border-stone-600 dark:hover:text-stone-300'
                            }`}
                        >
                          {sector.label}
                        </button>
                      ))}
                    </div>
                    {selectedSectors.length > 0 && (
                      <div className="mt-4 p-4 bg-stone-50 dark:bg-[#151514] rounded-lg border border-stone-200 dark:border-stone-800">
                        <div className="text-xs font-bold text-stone-500 mb-2">หุ้นในหมวดหมู่ที่เลือก (กดเพื่อเลือกล็อกหุ้นเฉพาะตัวได้)</div>
                        <div className="flex flex-col gap-3">
                          {selectedSectors.map((sectorId, idx) => {
                            const secLabel = availableSectors.find(a => a.id === sectorId)?.label;
                            const sectorStocks = Object.entries(stockSectors)
                              .filter(([ticker, s]) => s === sectorId && availableStocks.includes(ticker))
                              .sort(([a], [b]) => a.localeCompare(b));

                            if (sectorStocks.length === 0) return null;

                            return (
                              <div key={sectorId} className={`${idx > 0 ? 'pt-3 border-t border-stone-200 dark:border-stone-700/50' : ''}`}>
                                <div className="text-[10px] font-bold text-stone-400 mb-1.5">{secLabel}</div>
                                <div className="flex flex-wrap gap-2">
                                  {sectorStocks.map(([ticker]) => {
                                    const isLocked = lockedStocks.includes(ticker);
                                    return (
                                      <button
                                        key={ticker}
                                        type="button"
                                        onClick={() => {
                                          if (isLocked) {
                                            setLockedStocks(lockedStocks.filter(s => s !== ticker));
                                          } else {
                                            if (lockedStocks.length >= Number(numStocks)) {
                                              setToast({ message: `ล็อกหุ้นได้สูงสุด ${numStocks} ตัว`, type: 'error' });
                                              return;
                                            }
                                            setLockedStocks([...lockedStocks, ticker]);
                                          }
                                        }}
                                        className={`px-2.5 py-1 text-xs font-bold rounded transition-colors border ${isLocked
                                          ? 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800/50'
                                          : 'bg-white text-stone-600 border-stone-200 hover:bg-stone-100 dark:bg-[#1A1A19] dark:text-stone-400 dark:border-stone-700 dark:hover:bg-stone-800'
                                          }`}
                                      >
                                        {ticker}
                                      </button>
                                    )
                                  })}
                                </div>
                              </div>
                            );
                          })}
                          {Object.entries(stockSectors).filter(([ticker, sector]) => selectedSectors.includes(sector) && availableStocks.includes(ticker)).length === 0 && (
                            <div className="text-xs text-stone-400">ไม่มีหุ้นในหมวดหมู่นี้ที่พร้อมให้ลงทุน</div>
                          )}
                        </div>
                        <div className="mt-3 text-[11px] text-stone-400 leading-relaxed">
                          * หุ้นที่คุณ<strong className="text-amber-600 dark:text-amber-500 font-bold mx-1">ล็อก (สีเหลือง)</strong>จะถูกบังคับซื้อแน่นอน ส่วนหุ้นอื่นๆ ในหมวดหมู่นี้ที่ไม่ได้ล็อก AI จะช่วยคัดเลือกตัวที่ดีที่สุดให้เอง หรือคุณจะให้ระบบเลือกให้ทั้งหมดก็ได้
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ล็อกหุ้น */}
                  <div>
                    <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                      ล็อกหุ้นในพอร์ต <span className="text-stone-400 font-normal">(ไม่บังคับ, สูงสุด {numStocks || 0} ตัว)</span>
                    </label>
                    {lockedStocks.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {lockedStocks.map(stock => (
                          <span key={stock} className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 font-semibold rounded text-xs border border-amber-200 dark:border-amber-800">
                            {stock}
                            <button type="button" onClick={() => setLockedStocks(lockedStocks.filter(s => s !== stock))} className="hover:bg-amber-100 dark:hover:bg-amber-800 rounded p-0.5"><X className="w-3 h-3" /></button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="relative">
                      <input type="text" className="w-full px-4 py-2.5 rounded-lg border border-stone-200 dark:border-stone-700 text-sm outline-none bg-[#FAFAF8] dark:bg-[#111110] text-stone-900 dark:text-stone-100 focus:ring-2 focus:ring-amber-200 dark:focus:ring-amber-800 focus:border-amber-400"
                        placeholder="พิมพ์ค้นหาหุ้น เช่น TRUE, PTT" value={stockSearch} onChange={(e) => setStockSearch(e.target.value.toUpperCase())} disabled={isLoading || lockedStocks.length >= Number(numStocks)}
                      />
                      {stockSearch && (
                        <div className="absolute z-10 w-full mt-1 bg-white dark:bg-[#1A1A19] border border-stone-200 dark:border-stone-700 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                          {availableStocks.filter(s => s.includes(stockSearch) && !lockedStocks.includes(s)).map(stock => (
                            <button key={stock} type="button" className="w-full text-left px-4 py-2.5 hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-300 text-sm transition-colors border-b border-stone-100 dark:border-stone-800 last:border-0"
                              onClick={() => { if (lockedStocks.length < Number(numStocks)) { setLockedStocks([...lockedStocks, stock]); setStockSearch(''); } }}
                            >{stock}</button>
                          ))}
                          {availableStocks.filter(s => s.includes(stockSearch) && !lockedStocks.includes(s)).length === 0 && (
                            <div className="px-4 py-3 text-stone-400 text-sm text-center">ไม่พบหุ้น</div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 4. กำหนดมุมมองของนักลงทุน (Investor Views - Black-Litterman) */}
                  <div className="pt-4 border-t border-stone-100 dark:border-stone-800">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300">
                        มุมมองนักลงทุนต่อหุ้นรายตัว <span className="text-stone-400 font-normal">(Black-Litterman Views, ไม่บังคับ)</span>
                      </label>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 font-medium">
                        Bayesian Model
                      </span>
                    </div>
                    <p className="text-xs text-stone-500 dark:text-stone-400 mb-3 leading-relaxed">
                      กำหนดผลตอบแทนรายปีที่คุณคาดหวังต่อหุ้นเฉพาะตัว ระบบ Black-Litterman จะผสานมุมมองของคุณเข้ากับดุลยภาพตลาดอย่างเป็นวิทยาศาสตร์
                    </p>

                    {/* แสดงรายการมุมมองที่กำหนดไว้ */}
                    {Object.keys(investorViews).length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-3">
                        {Object.entries(investorViews).map(([stock, ret]) => (
                          <span key={stock} className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 font-semibold rounded-lg text-xs border border-blue-200 dark:border-blue-800 shadow-sm">
                            <span>{stock}:</span>
                            <span className={ret >= 0 ? "text-emerald-600 dark:text-emerald-400 font-bold" : "text-rose-600 dark:text-rose-400 font-bold"}>
                              {ret > 0 ? `+${ret}%` : `${ret}%`}
                            </span>
                            <button type="button" onClick={() => handleRemoveView(stock)} className="hover:bg-blue-100 dark:hover:bg-blue-800 rounded p-0.5 text-blue-600 dark:text-blue-300 transition-colors">
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    {/* แถวสำหรับเพิ่มมุมมองใหม่ */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 bg-stone-50 dark:bg-[#151514] rounded-xl border border-stone-200 dark:border-stone-800">
                      <div className="sm:col-span-5">
                        <select
                          value={viewStock}
                          onChange={(e) => setViewStock(e.target.value)}
                          disabled={isLoading}
                          className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1A1A19] text-stone-800 dark:text-stone-200 outline-none focus:border-blue-500"
                        >
                          <option value="">-- เลือกหุ้นเพื่อกำหนดมุมมอง --</option>
                          {availableStocks.map(s => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-4 relative">
                        <input
                          type="number"
                          step="0.5"
                          placeholder="คาดหวังกำไร เช่น 15"
                          value={viewReturn}
                          onChange={(e) => setViewReturn(e.target.value)}
                          disabled={isLoading}
                          className="w-full pl-3 pr-7 py-2 text-xs rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1A1A19] text-stone-800 dark:text-stone-200 outline-none focus:border-blue-500"
                        />
                        <span className="absolute right-2.5 top-2 text-xs text-stone-400 font-bold">%</span>
                      </div>
                      <div className="sm:col-span-3">
                        <button
                          type="button"
                          onClick={handleAddView}
                          disabled={isLoading || !viewStock || !viewReturn}
                          className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1 shadow-sm"
                        >
                          + เพิ่มมุมมอง
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Risk Level — Horizontal Radio */}
                  <div className="pt-4 border-t border-stone-100 dark:border-stone-800">
                    <label className="block text-sm font-semibold text-stone-700 dark:text-stone-300 mb-3">ระดับความเสี่ยง</label>
                    <div className="flex gap-3">
                      {(['low', 'medium', 'high'] as const).map((level) => (
                        <button key={level} type="button" disabled={isLoading}
                          onClick={() => setFormData({ ...formData, riskLevel: level })}
                          className={`flex-1 py-4 px-3 rounded-xl border text-center transition-all ${formData.riskLevel === level
                            ? (level === 'low' ? 'border-emerald-500 bg-emerald-500 text-white shadow-md' :
                              level === 'medium' ? 'border-amber-500 bg-amber-500 text-white shadow-md' :
                                'border-rose-500 bg-rose-500 text-white shadow-md')
                            : `border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-400 ${level === 'low' ? 'hover:border-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 hover:text-emerald-700 dark:hover:text-emerald-400' :
                              level === 'medium' ? 'hover:border-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 hover:text-amber-700 dark:hover:text-amber-400' :
                                'hover:border-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-400'
                            }`
                            } ${isLoading ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                          <div className="font-bold text-sm sm:text-base mb-1">{riskLabels[level].label}</div>
                          <div className={`text-xs ${formData.riskLevel === level ? 'text-white/90' : 'text-stone-400'}`}>{riskLabels[level].beta}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Submit */}
                  <button type="submit" disabled={isLoading}
                    className={`w-full mt-4 font-semibold py-3 px-8 rounded-lg text-sm flex justify-center items-center transition-all ${isLoading ? 'bg-stone-200 dark:bg-stone-800 text-stone-400 cursor-wait' : 'bg-amber-600 dark:bg-amber-600 text-white dark:text-white hover:bg-amber-700 dark:hover:bg-amber-700'}`}
                  >
                    {isLoading ? (
                      <>
                        <svg className="animate-spin -ml-1 mr-2 w-4 h-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                        กำลังประมวลผล...
                      </>
                    ) : (
                      <>ประมวลผลและสร้างพอร์ต <ArrowRight className="w-4 h-4 ml-2" /></>
                    )}
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}

      </div>

    </main>
  );
}