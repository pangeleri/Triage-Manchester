import React, { createContext, useContext, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  supabase,
  isSupabaseConfigured,
  isInvalidRefreshTokenError,
  clearInvalidLocalSession,
} from './supabase';

export type RolClinico = 'asistente' | 'enfermero' | 'medico' | 'administrador';

export const ROLES_VALIDOS: RolClinico[] = ['asistente', 'enfermero', 'medico', 'administrador'];

export const ROL_ETIQUETA: Record<RolClinico, string> = {
  asistente: 'Asistente',
  enfermero: 'Enfermería',
  medico: 'Médico/a',
  administrador: 'Administrador/a',
};

/**
 * Dominio interno para usuarios sin correo electrónico.
 * Supabase identifica a cada usuario por un email: si la persona escribe
 * solo su nombre de usuario (sin "@"), se completa con este dominio.
 * Ej.: "jperez" -> "jperez@triage.grierson.local"
 */
export const USER_DOMAIN =
  ((import.meta as any).env.VITE_AUTH_USER_DOMAIN as string | undefined)?.trim() || 'triage.grierson.local';

export const esEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export const usuarioAEmail = (usuario: string) => {
  const u = usuario.trim().toLowerCase();
  return u.includes('@') ? u : `${u}@${USER_DOMAIN}`;
};

export interface UsuarioActual {
  id: string;
  email: string;
  usuario: string;
  nombre: string;
  rol: RolClinico | null;
}

interface AuthContextValue {
  session: Session | null;
  usuario: UsuarioActual | null;
  cargando: boolean;
  ingresar: (usuario: string, contrasena: string) => Promise<{ error?: string }>;
  recuperarContrasena: (usuario: string) => Promise<{ error?: string; mensaje?: string }>;
  /** true cuando la persona llegó desde el enlace de "olvidé mi contraseña" */
  modoNuevaContrasena: boolean;
  cambiarContrasena: (nueva: string) => Promise<{ error?: string }>;
  salir: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const sessionAUsuario = (session: Session | null): UsuarioActual | null => {
  if (!session?.user) return null;
  const u = session.user;
  const email = u.email || '';
  const rol = (u.app_metadata?.rol_clinico as RolClinico | undefined) || null;
  const nombre =
    (u.user_metadata?.nombre as string | undefined) ||
    (u.user_metadata?.full_name as string | undefined) ||
    email.split('@')[0];
  return {
    id: u.id,
    email,
    usuario: email.endsWith(`@${USER_DOMAIN}`) ? email.split('@')[0] : email,
    nombre,
    rol: rol && ROLES_VALIDOS.includes(rol) ? rol : null,
  };
};

const traducirError = (msg: string) => {
  const m = msg.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Correo o contraseña incorrectos.';
  if (m.includes('email not confirmed')) return 'El usuario todavía no fue confirmado. Consultá con el administrador.';
  if (m.includes('failed to fetch') || m.includes('network')) return 'No hay conexión con el servidor. Verificá la red e intentá de nuevo.';
  if (m.includes('rate limit')) return 'Demasiados intentos. Esperá unos minutos e intentá de nuevo.';
  if (m.includes('refresh token')) return 'Tu sesión venció. Volvé a iniciar sesión.';
  return msg;
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [cargando, setCargando] = useState(true);
  const [modoNuevaContrasena, setModoNuevaContrasena] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setCargando(false);
      return;
    }
    let activo = true;

    // La sesión queda guardada en el navegador: si se corta la conexión,
    // quien ya ingresó puede seguir trabajando (los datos se sincronizan luego).
    // Si el refresh token guardado ya venció o fue revocado, limpiamos la sesión local
    // silenciosamente y mostramos el inicio de sesión sin lanzar errores en consola.
    supabase.auth
      .getSession()
      .then(async ({ data, error }) => {
        if (!activo) return;
        if (error) {
          if (isInvalidRefreshTokenError(error)) {
            await clearInvalidLocalSession();
          }
          setSession(null);
        } else {
          setSession(data.session);
        }
        setCargando(false);
      })
      .catch(async (err) => {
        if (!activo) return;
        if (isInvalidRefreshTokenError(err)) {
          await clearInvalidLocalSession();
        }
        setSession(null);
        setCargando(false);
      });

    const { data: sub } = supabase.auth.onAuthStateChange((evt, s) => {
      if (!activo) return;
      if (evt === 'PASSWORD_RECOVERY') setModoNuevaContrasena(true);
      if (evt === 'SIGNED_OUT') setModoNuevaContrasena(false);
      setSession(s);
    });

    return () => {
      activo = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // Activa el refresco automático solo mientras hay una sesión válida y la pestaña está visible.
  useEffect(() => {
    if (!supabase || !session) {
      supabase?.auth.stopAutoRefresh();
      return;
    }
    const syncAutoRefresh = () => {
      if (!supabase) return;
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    };

    syncAutoRefresh();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', syncAutoRefresh);
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', syncAutoRefresh);
      }
      supabase?.auth.stopAutoRefresh();
    };
  }, [session?.user?.id]);

  const ingresar: AuthContextValue['ingresar'] = async (usuario, contrasena) => {
    if (!supabase) return { error: 'El servidor de datos no está configurado.' };
    if (!usuario.trim() || !contrasena) return { error: 'Completá tu correo institucional y tu contraseña.' };
    if (!esEmail(usuario)) return { error: 'Ingresá tu correo institucional completo (ej.: nombre@buenosaires.gob.ar).' };
    const { error } = await supabase.auth.signInWithPassword({
      email: usuarioAEmail(usuario),
      password: contrasena,
    });
    return error ? { error: traducirError(error.message) } : {};
  };

  const recuperarContrasena: AuthContextValue['recuperarContrasena'] = async (usuario) => {
    const u = usuario.trim().toLowerCase();
    if (!esEmail(u)) {
      return { error: 'Escribí tu correo institucional en el campo de arriba y volvé a tocar "¿Olvidaste tu contraseña?".' };
    }
    if (!supabase) return { error: 'El servidor de datos no está configurado.' };
    const { error } = await supabase.auth.resetPasswordForEmail(u, {
      redirectTo: window.location.origin + window.location.pathname,
    });
    if (error) return { error: traducirError(error.message) };
    return { mensaje: `Si ${u} está registrado, vas a recibir un correo con el enlace para crear una nueva contraseña.` };
  };

  const cambiarContrasena: AuthContextValue['cambiarContrasena'] = async (nueva) => {
    if (!supabase) return { error: 'El servidor de datos no está configurado.' };
    if (nueva.length < 8) return { error: 'La contraseña debe tener al menos 8 caracteres.' };
    const { error } = await supabase.auth.updateUser({ password: nueva });
    if (error) return { error: traducirError(error.message) };
    setModoNuevaContrasena(false);
    return {};
  };

  const salir = async () => {
    if (supabase) {
      try {
        const { error } = await supabase.auth.signOut();
        if (error) await clearInvalidLocalSession();
      } catch {
        await clearInvalidLocalSession();
      }
    }
    setSession(null);
  };

  return (
    <AuthContext.Provider
      value={{ session, usuario: sessionAUsuario(session), cargando, ingresar, recuperarContrasena, modoNuevaContrasena, cambiarContrasena, salir }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
};

/** Id del usuario logueado, para completar creado_por / registrado_por / actualizado_por. */
export const getCurrentUserId = async (): Promise<string | null> => {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      if (isInvalidRefreshTokenError(error)) {
        await clearInvalidLocalSession();
      }
      return null;
    }
    return data.session?.user?.id ?? null;
  } catch (err) {
    if (isInvalidRefreshTokenError(err)) {
      await clearInvalidLocalSession();
    }
    return null;
  }
};

export { isSupabaseConfigured };
