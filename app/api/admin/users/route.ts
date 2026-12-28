import { NextResponse } from 'next/server';
import { clerkClient } from '@clerk/nextjs/server';
import { auth } from '@clerk/nextjs/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { userId, getToken } = await auth();
  
  if (!userId) {
    return NextResponse.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });
  }

  try {
    const token = await getToken();
    const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    // 1. Fetch DB users from FastAPI Backend
    const res = await fetch(`${apiBase}/api/admin/users`, {
      headers: { 'Authorization': `Bearer ${token}` },
      cache: 'no-store'
    });
    const dbData = await res.json().catch(() => ({ status: 'error', message: 'Backend error' }));
    
    if (!res.ok || dbData.status !== 'success') {
      return NextResponse.json(dbData, { status: res.ok ? 500 : res.status });
    }

    // 2. Fetch User list from Clerk (default limit is 10)
    const client = await clerkClient();
    const clerkUsersResponse = await client.users.getUserList({ limit: 100 });
    // In newer clerk sdks, getUserList returns { data: User[], totalCount: number }
    // If it's older it might just return User[] directly. Let's handle both.
    const clerkUsers = Array.isArray(clerkUsersResponse) ? clerkUsersResponse : clerkUsersResponse.data;

    // 3. Merge data using Clerk users as the base
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mergedUsers = clerkUsers.map((cUser: any) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const dbUser = dbData.data.find((u: any) => u.clerk_id === cUser.id);
      
      let email = '';
      if (cUser.emailAddresses && cUser.emailAddresses.length > 0) {
        email = cUser.emailAddresses[0].emailAddress;
      }
      
      let fullName = `${cUser.firstName || ''} ${cUser.lastName || ''}`.trim();
      if (!fullName) fullName = email ? email.split('@')[0] : 'No Name Provided'; // fallback to email prefix or No Name
      
      return {
        clerk_id: cUser.id,
        created_at: dbUser?.created_at || new Date(cUser.createdAt).toISOString(),
        last_login_at: dbUser?.last_login_at || new Date(cUser.lastSignInAt || cUser.createdAt).toISOString(),
        portfolio_count: dbUser?.portfolio_count || 0,
        role: dbUser?.role || 'user',
        fullName,
        email,
        imageUrl: cUser.imageUrl || ''
      };
    });

    
    // 3. Background Sync to FastAPI Database
    try {
      fetch(`${apiBase}/api/admin/users/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ users: mergedUsers }),
        cache: 'no-store'
      }).catch(err => console.error("Sync API Error (non-blocking):", err));
    } catch (e) {
      console.error("Sync trigger error:", e);
    }
    
    return NextResponse.json({ status: 'success', data: mergedUsers });
  } catch (error) {
    return NextResponse.json({ status: 'error', message: String(error) }, { status: 500 });
  }
}
