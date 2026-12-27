import journal from './meta/_journal.json';
import m0000 from './0000_inicial.sql';
import m0001 from './0001_200_postos_sin_qr.sql';
import m0002 from './0002_mis_postos.sql';
import m0003 from './0003_stock_sin_limite.sql';
import m0004 from './0004_corregir_cobros.sql';
import m0005 from './0005_cajas_e_impresoras.sql';
import m0006 from './0006_ultimo_respaldo.sql';

  export default {
    journal,
    migrations: {
      m0000,
m0001,
m0002,
m0003,
m0004,
m0005,
m0006
    }
  }
  