import { useState } from 'react';
import { useAvisos } from '../compartido/api.ts';
import { Atencion, useCuentas, useTickets, type Cobrando, type Vista } from '../compartido/Atencion.tsx';
import { MisPostos, NuevoPedido } from '../compartido/NuevoPedido.tsx';
import { Encabezado } from '../compartido/ui.tsx';

export default function Mozo() {
  const conectado = useAvisos({ tickets: ['tickets', 'cuentas', 'cuenta'], caja: ['cajas'], config: ['config'] });
  const tickets = useTickets();
  const cuentas = useCuentas();
  const [vista, setVista] = useState<Vista>('pendientes');
  const [cobro, setCobro] = useState<Cobrando | null>(null);
  // false: cerrado; null: abierto sin Posto elegido; numero: abierto en ese Posto.
  const [nuevo, setNuevo] = useState<number | null | false>(false);

  return (
    <div className="movil">
      <Encabezado iniciales titulo="Mozo" conectado={conectado} />
      <main>
        <Atencion vista={vista} cobro={cobro} setCobro={setCobro} medio={(busca) => (
          <>
            <button className="grande" onClick={() => setNuevo(null)}>+ Nuevo pedido</button>
            {!busca && <MisPostos elegir={setNuevo} />}
          </>
        )} />
      </main>
      <nav className="pie">
        <button className={vista === 'pendientes' ? '' : 'suave'} onClick={() => setVista('pendientes')}>Pendientes ({tickets.data?.length ?? 0})</button>
        <button className={vista === 'cuentas' ? '' : 'suave'} onClick={() => setVista('cuentas')}>Cuentas ({cuentas.data?.length ?? 0})</button>
      </nav>
      {nuevo !== false && <NuevoPedido inicial={nuevo} cerrar={() => setNuevo(false)} verCuenta={(p) => { setNuevo(false); setCobro({ posto: p }); }} />}
    </div>
  );
}
