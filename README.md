# Irix-APP

Panel de control y puente de datos para el prototipo **IRIX-01**: gafas HUD con un ESP32 y una pantalla SSD1306 de 128×64. La app corre en el navegador como PWA, habla con las gafas por Web Bluetooth y puede trabajar sin hardware mediante el simulador.

Este entorno no tiene la unidad `D:`. El proyecto está en esta carpeta. En Windows, el script de abajo lo copia a `D:\Documents\Tests\Irix-APP` e instala las dependencias.

## Crear la carpeta en Windows

Desde la carpeta que ya contiene estos archivos (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\New-IrixApp.ps1
```

Eso crea `D:\Documents\Tests\Irix-APP`, copia los fuentes (sin `node_modules` ni `dist`), corre `npm install` y los tests del protocolo.

Si los archivos ya están en esa ruta:

```powershell
Set-Location "D:\Documents\Tests\Irix-APP"
npm install
npm run test:protocol
npm run dev
```

Hace falta Node.js LTS (esta app se verificó con Node 22). El script corta si `npm` no está en el `PATH`.

## Desarrollo

```powershell
npm run dev
```

Abrí `http://localhost:5173` en Chrome o Edge. El service worker también se registra en desarrollo.

Para ver el celular en la misma red:

```powershell
npm run dev -- --host 0.0.0.0 --port 5173
```

Web Bluetooth en el teléfono exige HTTPS. `http://192.168.x.x` no alcanza. En el escritorio, `http://localhost` sí sirve.

## PWA

```powershell
npm run build
npm run preview
```

El manifest sale de `vite-plugin-pwa`:

- `name` y `short_name`: `Irix-APP`
- `display`: `standalone`
- `theme_color` y `background_color`: `#07080c`
- service worker con precache y `autoUpdate`

En Chrome: menú del navegador → Instalar Irix-APP. En Android, el mismo menú ofrece “Instalar app” cuando la página se sirve por HTTPS.

## Simulador

Si el navegador no expone `navigator.bluetooth`, la app entra sola al simulador y queda conectada. Si Chrome sí tiene Bluetooth, tocá **Usar simulador**.

Con el simulador conectado:

1. Elegí **Calle**, **Casa** o **Furtivo**. El selector manda `M:1`, `M:2` o `M:3`.
2. En Calle, **Camino limpio** manda `S:0:420:0::NONE:255`. **Lluvia 18m + BUS 4m** manda la alerta y el colectivo; el cristal sigue mostrando solo la distancia. En **GPS y navegación**, ingresá la latitud y longitud del destino; el origen puede venir de la ubicación actual del teléfono o ingresarse manualmente para probar sin GPS. La app calcula rumbo y distancia directa (no una ruta por calles) y actualiza la trama al cambiar esos valores. El alcance del protocolo limita esa distancia a 9.999 m. Los presets y controles manuales siguen disponibles.
3. En Casa, **Iniciar** manda `H:T:FOC:25:0:RUN`. La cuenta baja en el panel y en la vista HUD. Al llegar a cero aparece `EVT:TIMER_DONE|FOC|00:00`.
4. **+1** del agua manda `H:W:<actual>:<objetivo>`. **Botón agua** en la consola simula el aro de las gafas con `EVT:WATER_INC`.
5. En Furtivo, **Pulso 2s** manda `F:P` y la consola muestra `OK|F:P` y `EVT:PULSE`. La alerta silenciosa es `F:A:1` / `F:A:0`. **Sincronizar batería** manda `B:<pct>`.
6. **Preguntar Q**, o el atajo `Q` de la consola, imprime `OK|Q|...` con las 17 columnas del snapshot.
7. La consola también acepta una línea a mano. TX/RX quedan en pantalla y en `console` como `[IRIX TX]` / `[IRIX RX]`. Para comandos físicos muestra los ACK pendientes, confirma los ecos `OK|...` y avisa si llega una respuesta no reconocida o no hay confirmación en 3 s.

## IRIX-01 por Web Bluetooth

1. Flasheá el ESP32 con un UART Nórdico en estos UUID:
   - Servicio: `6E400001-B5A3-F393-E0A9-E50E24DCCA9E`
   - RX (Write / Write Without Response), el teléfono escribe acá: `6E400002-B5A3-F393-E0A9-E50E24DCCA9E`
   - TX (Notify), el teléfono escucha acá: `6E400003-B5A3-F393-E0A9-E50E24DCCA9E`
2. El nombre BLE tiene que empezar con `IRIX` (por ejemplo `IRIX-01`).
3. Cada trama es ASCII y termina en `\n`. Si un notify parte la línea, la app reensambla el buffer.
4. Apagá el simulador, tocá **Conectar IRIX-01** y elegí el dispositivo. Al abrir el enlace, la app manda `Q`.
5. Si el enlace se cae, hay un reintento. Si ese reintento falla, el estado queda en error y hay que conectar de nuevo.
6. Chrome de escritorio acepta Web Bluetooth en `localhost`. En el teléfono hace falta HTTPS.

La geolocalización requiere un contexto seguro (HTTPS o `localhost`) y permiso del navegador. La app usa la ubicación disponible del dispositivo (GPS o proveedor de ubicación del sistema), informa el estado, la precisión y la hora del último punto. Tras un timeout mantiene la búsqueda activa; podés reintentar o cambiar a **Origen manual**. En esa opción ingresá origen y destino, y elegí **Calcular y enviar desde origen manual** para probar el cálculo y la trama sin depender del GPS.

Al usar GPS o el origen manual, observá **Estado de envío** y la consola: `BLE escribió S:...` significa que el navegador completó la escritura, no que el cristal haya actualizado. Con el sketch legado, la respuesta `RX OK|M:...` solo devuelve modo, batería y algunos datos de Casa; no incluye rumbo ni distancia. La vista HUD de la app es una previsualización local, así que verificá la navegación en el cristal.

El cálculo de navegación se hace localmente. Para consultar el clima, activá la casilla de consentimiento: la PWA envía las coordenadas actuales a Open-Meteo; con navegación GPS activa, refresca cada 15 minutos. La alerta de lluvia tiene prioridad y la alerta térmica se activa con sensación térmica de 32 °C o más. Los presets y controles manuales siguen disponibles si se deniega el permiso o falla la consulta.

El firmware debe aplicar la misma tabla que `src/protocol/glassesProtocol.ts`:

| Teléfono → gafas | Significado |
| --- | --- |
| `M:1` `M:2` `M:3` | Calle, Casa, Furtivo |
| `S:<hdg>:<m>:<wx>:<tag>:<evt>:<min>` | Rumbo 0–7, metros, clima 0/1/2, tag (`18m`, `32>19`), `BUS`/`CAL`/`NONE`, minutos 0–20 o 255 |
| `H:T:<FOC\|HOR>:<mm>:<ss>:<RUN\|PAUSE\|RESET\|SUB>` | Temporizador. `SUB` resta 60 s. `RUN` con el mismo setpoint reanuda |
| `H:E:<texto>` | Alerta de entorno. Vacío si no hay |
| `H:W:<actual>:<objetivo>` | Contador de agua, valor absoluto |
| `F:P` | Pulso de 2 s |
| `F:A:1` / `F:A:0` | Alerta crítica silenciosa |
| `B:<0-100>` | Batería |
| `Q` | Pedir snapshot |

| Gafas → teléfono | Significado |
| --- | --- |
| `OK\|<eco>` | Ack del comando |
| `OK\|Q\|<17 campos separados por \|>` | Snapshot completo |
| `EVT:MODE_NEXT` | El aro pidió el modo siguiente |
| `EVT:WATER_INC` | El aro sumó uno al agua |
| `EVT:PULSE` | Arrancó el pulso |
| `EVT:TIMER_DONE\|<FOC\|HOR>\|00:00` | El temporizador llegó a cero |

Para el sketch legado, la app adapta Calle a `S:<rumbo>|<metros>|<clima>:<tag>|<evento>:<minutos>` y el temporizador a `H:T:<tipo>|<segundos restantes>|<0 detenido / 1 en marcha>`. También reconoce el resumen `OK|M:...` aunque no termine en salto de línea. El resumen no incluye rumbo ni distancia ni indica si el temporizador está corriendo; esos cambios deben verificarse en el cristal.

El cristal de 1 cm muestra una sola métrica: distancia en Calle (sin dibujar alertas), temporizador o aviso en Casa, y un trazo de 1 px o un pulso breve en Furtivo.

## Tests

```powershell
npm run test:protocol
npm run lint
npm run build
```

## Migración a React Native

`src/protocol/glassesProtocol.ts` no importa DOM ni React. Se puede copiar tal cual.

1. Conservá serializar, parsear, `applyCommand`, `reduceInbound`, `tickSecond` y `takeLines`.
2. Reemplazá `src/ble/useGlassesBle.ts` por un hook sobre `react-native-ble-plx` (u otra librería BLE). Los UUID no cambian.
3. Escribí en la característica RX con la línea más `\n`. Escuchá notify en TX y pasá los bytes por `takeLines` y `parseInbound`.
4. El simulador es el mismo `applyCommand`: si no hay periférico, no abras BLE y aplicá el comando en memoria. Los botones del aro siguen siendo `EVT:MODE_NEXT` y `EVT:WATER_INC`.
5. Las pantallas (`ModeStreetPanel`, `ModeHomePanel`, `ModeStealthPanel`, `HudPreviewCard`, `ProtocolConsole`) hay que reescribirlas en componentes nativos. El estado que consumen ya está en `GlassesSnapshot`.
6. La cuenta regresiva local es un predictor. El ESP32 manda `EVT:TIMER_DONE` y responde `Q`; esa respuesta pisa el estado.
