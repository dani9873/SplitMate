# Mini-fase UX-1: ayuda contextual con botón «?»

Fecha: 2026-12-03. Rama: `fase-ux-ayuda`.

## Objetivo

Que quien entra por primera vez, incluida la persona que llega por un enlace de invitación,
entienda los conceptos que hoy no son obvios, sin salir de la pantalla donde está.

## Alcance

Dentro: un botón «?» reutilizable, su explicación corta en `es` y `en`, y su colocación en los
formularios de movimiento y de grupo, invitar, unirse y saldos.

Fuera: manual completo de uso (fase posterior), cambios de datos, esquema, servidor o Supabase,
tutorial de primera vez, y dependencias nuevas (no hace falta build nativo).

Alcance confirmado el 2026-12-03: a la lista pedida se suman «¿Quién eres?» (unirse), el tipo de
movimiento (gasto, ingreso, transferencia) y saldos con liquidación.

## Decisiones

### 1. Dónde se muestra la explicación

- **A. Hoja inferior (elegida).** Reutiliza `Sheet`: ya es modal para el lector de pantalla,
  cierra con el botón atrás, el fondo y la X, respeta bordes seguros, teclado y modo oscuro.
- B. Ventana emergente anclada al botón. Hay que medir posiciones y se rompe con letra grande.
- C. `Alert.alert`. Sin ejemplos con formato, sin tema propio y sin devolver el foco.

El texto va en un `ScrollView` dentro de la hoja, porque con letra grande puede pasar del 85 % de
alto.

### 2. Cómo se reparte el código

- **A. Dos piezas (elegida).** `src/ui/HelpButton.tsx` solo presenta: recibe textos ya
  traducidos, como `IconButton`. `src/features/help/` tiene el catálogo de temas y
  `<HelpTopic topic="split" />`, que traduce y lo pinta.
- B. Cada pantalla arma sus textos y usa `HelpButton`. Repite claves y no hay un sitio que probar.
- C. `HelpButton` lee i18n por clave. Mete contenido de funcionalidades en el sistema de diseño.

El catálogo usa claves literales, así `tsc` rechaza una clave que no exista. La paridad `es`/`en`
la cubre `src/i18n/__tests__/locales.test.ts` sin cambios.

### 3. Una hoja por concepto o una por opción

- **A. Una hoja por concepto con varias secciones (elegida).** «Dividir entre» explica las cuatro
  formas juntas, que es lo que permite compararlas.
- B. El contenido cambia según la forma elegida. Obliga a ir probando para entender las otras.

### 4. Accesibilidad

- Botón: `IconButton` (44 × 44, rol `button`, guardia de doble toque) con la etiqueta
  «Ayuda: {título}», para que dos «?» de una pantalla se distingan.
- Hoja: `accessibilityViewIsModal`, título y encabezados de sección con rol `header`.
- Al cerrar, el foco del lector vuelve al botón con
  `AccessibilityInfo.sendAccessibilityEvent(nodo, 'focus')`, tras la animación de salida.
  `IconButton` pasa a aceptar `ref`.
- Al abrir se cierra el teclado del sistema.
- Colores solo por tokens (`fg`, `fgMuted`, `surface`): claro y oscuro sin código aparte.

## Lista final de temas y ubicación

| Tema (`topic`)   | Dónde va el «?»                                                   | Qué explica                                                                 |
| ---------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `entryType`      | Junto al selector Gasto / Ingreso / Transferencia (solo al crear) | Los tres tipos; la transferencia registra una devolución y no mueve dinero  |
| `entryCurrency`  | Junto al botón de moneda del movimiento                           | Se puede gastar en otra moneda; los saldos van en la del grupo              |
| `exchangeRate`   | Junto al campo de tasa (solo con otra moneda)                     | Qué número escribir, con ejemplo; la app no consulta tasas                  |
| `category`       | Junto a «Categoría»                                               | Para qué sirve; es opcional; tocar otra vez la quita                        |
| `payer`          | Junto a «Pagó»                                                    | Quién puso el dinero; varios pagadores                                      |
| `receiver`       | Junto a «Recibió» (ingresos)                                      | Quién tiene el dinero que entró                                             |
| `split`          | Junto a «Dividir entre» / «Para quién»                            | Igual, montos, porcentajes y partes, con ejemplos; el sobrante del redondeo |
| `groupCurrency`  | Junto a «Moneda del grupo» (crear y ajustes)                      | Moneda de los saldos; no cambia con movimientos                             |
| `inviteLink`     | Junto a la introducción de Invitar                                | Qué es un enlace y qué es un miembro sin cuenta                             |
| `inviteDuration` | Junto a «Cuánto dura el enlace»                                   | Vencimiento; revocar antes                                                  |
| `inviteUses`     | Junto a «Enlaces»                                                 | Usos (10 por enlace), estados, compartir de nuevo                           |
| `whoAreYou`      | Junto a «¿Quién eres?» al unirse                                  | Elegir un nombre o entrar como alguien nuevo                                |
| `balances`       | Encima de la tarjeta de saldos                                    | «Le deben» y «debe», y de dónde salen                                       |
| `settlement`     | Junto a «Transferencias sugeridas»                                | Por qué son pocas; «Marcar como pagada» no mueve dinero                     |

Notas sobre la exactitud de los textos (contrastados con el código):

- La app no permite hoy crear categorías propias ni muestra estadísticas: el texto no las promete.
- Los enlaces que crea la app admiten 10 usos fijos (`InviteGroupScreen.tsx`); no se elige. Si
  cambia ese número, cambia el texto.
- El sobrante del redondeo se reparte por mayor residuo (`src/domain/allocate.ts`).
- La liquidación es mínima de forma exacta hasta 16 personas con saldo; el texto dice «la menor
  cantidad de pagos posible» sin prometer una cifra.

`MemberSelect` es un `Pressable` completo: el «?» de «Pagó» va a su lado, nunca dentro. Con
varios pagadores va junto al encabezado.

## Errores y casos límite

La ayuda es texto local: funciona sin conexión y no escribe nada. Abrirla en un formulario no
pierde lo escrito, porque la pantalla sigue montada. En grupos de solo lectura los «?» siguen
disponibles donde su sección se muestra.

## Pruebas

React Native Testing Library por pieza y por pantalla: el botón existe con su etiqueta, abre la
hoja con el texto correcto, se cierra, ignora el doble toque y devuelve el foco; en cada pantalla,
el «?» aparece solo cuando su sección aparece y abrirlo no cambia los datos del formulario.
Manual en el teléfono: TalkBack, modo oscuro, letra grande y teclado abierto.

## Fase posterior (anotada)

Manual de uso completo dentro de la app, probablemente desde Ajustes, reutilizando estos textos.
Posible también: ayuda en la hoja de sincronización y conflictos.
