/**
 * Programa que se instala en la PC de cada caja (Windows): recibe los tickets del sistema y los manda a la impresora.
 * Es un .cmd que se copia a si mismo como .ps1, asi que el mismo texto vale para los dos.
 * Solo ASCII (Windows PowerShell lo lee con la codificacion de la PC) y sin acentos graves ni llaves con signo pesos.
 */
const PROGRAMA = String.raw`<# :
@echo off
set "FDO_CARPETA=%LOCALAPPDATA%\FdodeJaneiro"
if not exist "%FDO_CARPETA%" mkdir "%FDO_CARPETA%"
copy /y "%~f0" "%FDO_CARPETA%\impresora.ps1" >nul
start "" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%FDO_CARPETA%\impresora.ps1"
echo.
echo  Listo. El programa de impresion quedo abierto, minimizado en la barra de tareas,
echo  y se abre solo cada vez que se prende esta PC.
echo.
echo  Ya podes elegir la impresora en el sistema: Administracion, Impresoras.
echo.
pause
exit /b
#>
$Url = '@@URL@@'
$Token = '@@TOKEN@@'
$Nombre = '@@NOMBRE@@'

$ErrorActionPreference = 'Stop'
$Host.UI.RawUI.WindowTitle = 'Impresora FdodeJaneiro - no cerrar'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class ImpresoraFdo {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class Documento {
    [MarshalAs(UnmanagedType.LPWStr)] public string Nombre;
    [MarshalAs(UnmanagedType.LPWStr)] public string Salida;
    [MarshalAs(UnmanagedType.LPWStr)] public string Tipo;
  }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinterW(string nombre, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinterW(IntPtr h, int nivel, [In] Documento d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] datos, int n, out int escritos);
  static void Ver(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }
  public static void Mandar(string impresora, byte[] datos) {
    IntPtr h;
    Ver(OpenPrinterW(impresora, out h, IntPtr.Zero));
    try {
      Documento d = new Documento(); d.Nombre = "Ticket FdodeJaneiro"; d.Tipo = "RAW";
      Ver(StartDocPrinterW(h, 1, d) != 0);
      try {
        Ver(StartPagePrinter(h));
        int n; Ver(WritePrinter(h, datos, datos.Length, out n));
        Ver(EndPagePrinter(h));
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@

function Write-Aviso($texto) { Write-Host ((Get-Date -Format 'dd/MM HH:mm:ss') + '  ' + $texto) }

function Send-Sistema($ruta, $datos) {
  $json = ConvertTo-Json -InputObject $datos -Compress -Depth 5
  $r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri ($Url + $ruta) -Headers @{ Authorization = 'Bearer ' + $Token } -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 20
  return ConvertFrom-Json ([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()))
}

function Get-Impresoras { return @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters | Sort-Object) }

function Out-Pendientes {
  $r = Send-Sistema '/api/impresion/pendientes' @{}
  foreach ($t in @($r.tickets)) {
    $falla = ''
    try {
      $bytes = [Convert]::FromBase64String($t.contenido)
      if ($env:FDO_PRUEBA) { [IO.File]::WriteAllBytes((Join-Path $env:FDO_PRUEBA ('ticket-' + $t.id + '.bin')), $bytes) }
      else { [ImpresoraFdo]::Mandar($t.impresora, $bytes) }
      Write-Aviso ('Ticket ' + $t.id + ' enviado a ' + $t.impresora)
    } catch {
      $falla = $_.Exception.GetBaseException().Message
      Write-Aviso ('Ticket ' + $t.id + ' con error en ' + $t.impresora + ': ' + $falla)
    }
    $null = Send-Sistema ('/api/impresion/' + $t.id + '/resultado') @{ error = $falla }
  }
}

# Se abre solo al prender la PC.
if (-not $env:FDO_PRUEBA) {
  $acceso = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Impresora FdodeJaneiro.lnk'))
  $acceso.TargetPath = 'powershell.exe'
  $acceso.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
  $acceso.WindowStyle = 7
  $acceso.Save()
}

# Uno solo a la vez. Si se instala de nuevo, el anterior ve que el archivo cambio y se cierra.
$version = (Get-Item $PSCommandPath).LastWriteTimeUtc
$unico = New-Object Threading.Mutex($false, 'FdodeJaneiroImpresora')
try { if (-not $unico.WaitOne(30000)) { Write-Aviso 'Ya esta abierto en otra ventana.'; Start-Sleep 5; exit } } catch [Threading.AbandonedMutexException] { }

Write-Host ''
Write-Host ('  Impresora FdodeJaneiro - ' + $Nombre)
Write-Host '  Deja esta ventana minimizada: si se cierra, esta caja no imprime.'
Write-Host ''
$espera = 2
while ($true) {
  $ws = New-Object Net.WebSockets.ClientWebSocket
  try {
    $ws.Options.SetRequestHeader('Authorization', 'Bearer ' + $Token)
    if (-not $ws.ConnectAsync([Uri]($Url.Replace('http', 'ws') + '/api/impresion/conectar'), [Threading.CancellationToken]::None).Wait(20000)) { throw 'El sistema no contesta.' }
    $lista = Get-Impresoras
    $null = Send-Sistema '/api/impresion/impresoras' @{ impresoras = $lista }
    Write-Aviso 'Conectado. Esperando tickets.'
    $espera = 2
    Out-Pendientes
    $buffer = New-Object 'ArraySegment[byte]' (,(New-Object byte[] 1024))
    $leer = $ws.ReceiveAsync($buffer, [Threading.CancellationToken]::None)
    $ultimo = Get-Date
    $latido = Get-Date
    while ($true) {
      if ($leer.Wait(1000)) {
        $x = $leer.Result
        if ($x.MessageType -eq 'Close') { throw 'El sistema corto la conexion.' }
        $ultimo = Get-Date
        $mensaje = [Text.Encoding]::UTF8.GetString($buffer.Array, 0, $x.Count)
        $leer = $ws.ReceiveAsync($buffer, [Threading.CancellationToken]::None)
        if ($mensaje -eq 'imprimir') { Out-Pendientes }
      }
      if ((Get-Item $PSCommandPath).LastWriteTimeUtc -ne $version) { exit }
      if (((Get-Date) - $latido).TotalSeconds -ge 40) {
        $latido = Get-Date
        if (($latido - $ultimo).TotalSeconds -gt 100) { throw 'Se perdio la conexion.' }
        $null = $ws.SendAsync((New-Object 'ArraySegment[byte]' (,[Text.Encoding]::UTF8.GetBytes('ping'))), 'Text', $true, [Threading.CancellationToken]::None).Wait(10000)
        $ahora = Get-Impresoras
        if (($ahora -join '|') -ne ($lista -join '|')) { $lista = $ahora; $null = Send-Sistema '/api/impresion/impresoras' @{ impresoras = $lista } }
      }
    }
  } catch {
    $m = $_.Exception.GetBaseException().Message
    if ($m -match '401') { $m = 'Esta PC ya no esta autorizada. Descarga de nuevo el programa desde Administracion, Impresoras.'; $espera = 60 }
    Write-Aviso ('Sin conexion: ' + $m + ' Reintento en ' + $espera + ' segundos.')
  } finally { $ws.Dispose() }
  for ($i = 0; $i -lt $espera; $i++) {
    Start-Sleep 1
    if ((Get-Item $PSCommandPath).LastWriteTimeUtc -ne $version) { exit }
  }
  $espera = [Math]::Min($espera * 2, 60)
}
`;

const soloAscii = (t: string) => t.normalize('NFD').replace(/[^A-Za-z0-9 ._-]/g, '');

export const programaPara = (d: { url: string; token: string; nombre: string }) => PROGRAMA
  .replace('@@URL@@', () => new URL(d.url).origin).replace('@@TOKEN@@', () => d.token).replace('@@NOMBRE@@', () => soloAscii(d.nombre))
  .replaceAll('\n', '\r\n');
