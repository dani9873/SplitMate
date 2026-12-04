// El único lugar que usa el router sin protección.
// eslint-disable-next-line no-restricted-imports
import { useRouter } from 'expo-router';
import { NavigationContext } from 'expo-router/react-navigation';
import { useContext, useMemo, useRef } from 'react';

/** Tiempo en que una misma navegación repetida se considera un toque doble. */
export const NAVIGATION_COOLDOWN_MS = 600;

type Router = ReturnType<typeof useRouter>;

/**
 * `useRouter` protegido contra toques repetidos. Toda navegación de la app pasa por aquí (lo exige
 * ESLint). Tiene dos capas:
 *
 * 1. La pantalla que ya navegó, y por eso perdió el foco, no navega más hasta recuperarlo. Es la
 *    que cubre un teléfono lento: `push` solo encola la acción, y el segundo toque puede atenderse
 *    cuando la pantalla nueva ya se dibujó o llegar durante la animación, con cualquier ventana de
 *    tiempo vencida.
 * 2. La misma navegación (método y destino) repetida dentro de `NAVIGATION_COOLDOWN_MS` se ignora.
 *    Cubre los componentes que viven fuera de una pantalla, como los avisos, y los toques que
 *    llegan antes de que la acción encolada se despache.
 *
 * Dos navegaciones distintas seguidas desde el mismo manejador, como `replace` y luego `push`,
 * pasan las dos.
 */
export function useGuardedRouter(): Router {
  const router = useRouter();
  // La pantalla que contiene a este componente; `undefined` fuera de un navegador.
  const navigation = useContext(NavigationContext);
  const last = useRef<{ key: string; at: number } | null>(null);

  return useMemo(() => {
    const allowed = (key: string): boolean => {
      if (navigation && !navigation.isFocused()) {
        return false;
      }
      const now = Date.now();
      const previous = last.current;
      if (previous && previous.key === key && now - previous.at < NAVIGATION_COOLDOWN_MS) {
        return false;
      }
      last.current = { key, at: now };
      return true;
    };
    const keyOf = (method: string, href: unknown) => `${method}:${JSON.stringify(href ?? null)}`;

    return {
      ...router,
      push: (...args: Parameters<Router['push']>) => {
        if (allowed(keyOf('push', args[0]))) router.push(...args);
      },
      replace: (...args: Parameters<Router['replace']>) => {
        if (allowed(keyOf('replace', args[0]))) router.replace(...args);
      },
      navigate: (...args: Parameters<Router['navigate']>) => {
        if (allowed(keyOf('navigate', args[0]))) router.navigate(...args);
      },
      back: () => {
        if (allowed('back')) router.back();
      },
    };
  }, [router, navigation]);
}
