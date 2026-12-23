import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router';
import { Bienvenida, Entrar, Pedido } from './cliente/Cliente.tsx';
import { ErrorApi } from './compartido/api.ts';
import { Inicio, Login, SoloRol } from './compartido/ui.tsx';
import './estilos.css';

const Barra = lazy(() => import('./barra/Barra.tsx'));
const Caja = lazy(() => import('./caja/Caja.tsx'));
const Mozo = lazy(() => import('./mozo/Mozo.tsx'));
const Admin = lazy(() => import('./admin/Admin.tsx'));
const Gerencia = lazy(() => import('./gerencia/Gerencia.tsx'));

// networkMode: se intenta siempre; si no hay conexion, el error lo muestra cada pantalla.
const qc = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'always', retry: (n, e) => n < 2 && !(e instanceof ErrorApi && e.estado >= 400 && e.estado < 500) },
    mutations: { networkMode: 'always' },
  },
});

createRoot(document.getElementById('app')!).render(
  <QueryClientProvider client={qc}>
    <BrowserRouter>
      <Suspense fallback={<p className="centro">Cargando…</p>}>
        <Routes>
          <Route path="/" element={<Inicio />} />
          <Route path="/login" element={<Login />} />
          <Route path="/p/:token" element={<Entrar />} />
          <Route path="/bienvenida" element={<Bienvenida />} />
          <Route path="/pedido" element={<Pedido />} />
          <Route path="/barra" element={<SoloRol roles={['barra', 'admin']}><Barra /></SoloRol>} />
          <Route path="/cocina" element={<SoloRol roles={['cocina', 'admin']}><Barra key="cocina" sector="cocina" /></SoloRol>} />
          <Route path="/caja" element={<SoloRol roles={['cajero', 'admin']}><Caja /></SoloRol>} />
          <Route path="/mozo" element={<SoloRol roles={['mozo']}><Mozo /></SoloRol>} />
          <Route path="/admin/*" element={<SoloRol roles={['admin']}><Admin /></SoloRol>} />
          <Route path="/gerencia" element={<SoloRol roles={['gerencia', 'admin']}><Gerencia /></SoloRol>} />
          <Route path="*" element={<p className="centro">Página no encontrada.</p>} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </QueryClientProvider>,
);
