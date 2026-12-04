# Mini-fase UX-2: corrección de errores visuales

Errores reportados en un Poco X3.

- [x] Doble toque abre dos veces la misma pantalla. Causa: la guardia era una ventana de tiempo y
  `push` solo encola la acción. Ahora la pantalla sin foco no navega (`useGuardedRouter`) y ESLint
  prohíbe usar el router de Expo sin él.
- [x] El ícono elegido en el selector no cambiaba con el color. Causa: su fondo era fijo.
- [x] Colores de grupo apagados. Estilo elegido: relleno intenso, con variante por tema y 3:1 contra
  el fondo (cambia también el modo claro).
- [x] Prueba en el teléfono y PR #8 con el CI en verde

**Siguiente paso:** ninguno, mini-fase completa.
