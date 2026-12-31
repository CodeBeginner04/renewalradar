import { StrictMode, useCallback, useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import { api, Empty } from './lib';
import { Calendar, Connect, ContractDetail, Contracts, Overview, Vendors } from './pages';
import './styles.css';

// Replace these placeholder phrases with your own (add or remove lines as needed).
const LOGIN_PHRASES = [
  'Sulochana',
  'I want to meet you',
  'Decide the time and location, and let me know',
  'You know who this is',
];

function SignIn({ onDone }: { onDone: () => void }) {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api(signup ? '/signup' : '/login', 'POST', { ...f, sample_data: f.sample_data === 'on' });
      onDone();
    } catch (err: any) { setError(err.message); }
  }
  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[1fr_24rem]">
      <div className="flex flex-col justify-center bg-white px-8 py-12 sm:px-12 lg:px-16 lg:py-16">
        <div className="space-y-2 sm:space-y-3">
          {LOGIN_PHRASES.map((phrase, i) => (
            <p
              key={i}
              className="text-[clamp(2.5rem,6.5vw,6.25rem)] font-semibold leading-[1.05] tracking-tight text-slate-900"
            >
              {phrase}
            </p>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-center bg-white p-8 lg:border-l lg:border-slate-100">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <h2 className="text-xl font-semibold">{signup ? 'Create your workspace' : 'Sign in'}</h2>
          {signup && <label className="label">Company name<input className="input" name="name" required minLength={2} /></label>}
          <label className="label">Username or email<input className="input" name="username" required autoComplete="username" /></label>
          <label className="label">Password<input className="input" name="password" type="password" required minLength={signup ? 8 : 1} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
          {signup && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="sample_data" defaultChecked /> Add sample data (marked Demo)</label>}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button className="btn btn-primary w-full">{signup ? 'Create workspace' : 'Sign in'}</button>
          <button type="button" className="w-full cursor-pointer text-sm text-indigo-700" onClick={() => (setSignup(!signup), setError(''))}>
            {signup ? 'I already have an account' : 'New here? Create a private workspace'}
          </button>
        </form>
      </div>
    </div>
  );
}

const NAV = [['/', 'Overview'], ['/contracts', 'Contracts'], ['/vendors', 'Vendors'], ['/calendar', 'Calendar'], ['/connect', 'Connect Claude']];

function App() {
  const [me, setMe] = useState<{ name: string } | null>();
  const load = useCallback(() => api('/me').then(setMe).catch(() => setMe(null)), []);
  useEffect(() => {
    load();
    const out = () => setMe(null);
    window.addEventListener('signed-out', out);
    return () => window.removeEventListener('signed-out', out);
  }, [load]);
  if (me === undefined) return null;
  if (!me) return <SignIn onDone={load} />;
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-slate-200 bg-white p-4 md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-b-0 md:border-r">
        <p className="text-lg font-semibold text-indigo-700">RenewalRadar</p>
        <p className="text-xs text-slate-500">{me.name}</p>
        <nav className="mt-4 flex flex-wrap gap-1 md:flex-col">
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</NavLink>
          ))}
        </nav>
        <button className="mt-4 cursor-pointer px-3 text-sm text-slate-500" onClick={() => api('/logout', 'POST').then(() => setMe(null))}>Sign out</button>
      </aside>
      <main className="mx-auto min-w-0 max-w-6xl flex-1 p-4 md:p-8">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/contracts" element={<Contracts />} />
          <Route path="/contracts/:id" element={<ContractDetail />} />
          <Route path="/vendors" element={<Vendors />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/connect" element={<Connect />} />
          <Route path="*" element={<Empty title="Page not found">Use the menu to continue.</Empty>} />
        </Routes>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>);
