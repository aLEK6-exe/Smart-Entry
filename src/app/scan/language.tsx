"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const spanish = {
  "Scanner": "Escáner",
  "Device details": "Detalles del dispositivo",
  "to prepare an event.": "para preparar un evento.",
  "Sign out": "Cerrar sesión",
  "Sign in": "Iniciar sesión",
  "No connection — showing what this phone has saved.": "Sin conexión. Se muestran los datos guardados.",
  "Could not load your events. Check the connection and reload.": "No se pudieron cargar tus eventos. Revisá la conexión y volvé a cargar la página.",
  "Sync": "Sincronización",
  "Event": "Evento",
  "Choose an event…": "Elegí un evento…",
  "No events to scan. Ask your organizer for an assignment.": "No tenés eventos asignados. Consultá con la organización.",
  "Gate name": "Nombre de la puerta",
  "Choose an event and name your gate first.": "Elegí un evento e indicá la puerta para continuar.",
  "Secure connection (HTTPS)": "Conexión segura (HTTPS)",
  "Service worker supported": "Navegador compatible con el modo sin conexión",
  "Service worker controlling this page": "Modo sin conexión activado",
  "Added to the home screen": "Acceso desde la pantalla de inicio",
  "Storage protected from clean-up": "Almacenamiento protegido",
  "Scanner files saved on this phone": "Escáner guardado en el teléfono",
  "Event pack saved": "Lista de entradas guardada",
  "Signed in as": "Sesión iniciada como",
  "scans pending sync": "lecturas pendientes de sincronizar",
  "Sync failed. Retrying automatically.": "Error de sincronización. Se reintentará automáticamente.",
  "Online": "En línea",
  "Offline": "Sin conexión",
  "Setup": "Preparación",
  "Scan": "Escanear",
  "Preparing…": "Preparando…",
  "Prepare for offline": "Preparar para uso sin conexión",
  "Ready to work offline": "Listo para usar sin conexión",
  "Not ready for offline yet": "Pendiente de preparación",
  "Syncing…": "Sincronizando…",
  "Sync now": "Sincronizar ahora",
  "Camera and offline need https://": "Abrí el escáner con HTTPS.",
  "First visit: reload once and this turns green.": "Volvé a cargar la página para activar el modo sin conexión.",
  "Open this page from the home-screen icon.": "Abrí el escáner desde el ícono de inicio.",
  "Tap Prepare to request it.": "Tocá el botón de preparación para solicitarlo.",
  "The saved pack is unreadable — tap Prepare again.": "La lista está dañada. Volvé a preparar el evento.",
  "Choose an event, then tap Prepare.": "Elegí un evento y preparalo.",
  "Tap Prepare to download it.": "Prepará el evento para descargar la lista.",
  "Sign out failed — check the connection and try again.": "No se pudo cerrar la sesión. Revisá la conexión e intentá de nuevo.",
  "Offline setup failed. Reload and try again.": "No se pudo preparar el teléfono. Volvé a cargar la página e intentá de nuevo.",
  "Some files could not be saved. Check your connection and try again.": "La descarga está incompleta. Revisá la conexión y volvé a preparar el evento.",
  "Signed out. Sign in and prepare again.": "Iniciá sesión y volvé a preparar el evento.",
  "This account cannot prepare that event.": "Esta cuenta no tiene acceso al evento.",
  "Admitted": "Ingresos",
  "Manual admission": "Ingreso manual",
  "Cancelled sheet": "Ingreso cancelado",
  "All used": "Sin ingresos disponibles",
  "Voided": "Anulada",
  "Forged": "Falsa",
  "Invalid": "Inválida",
  "Wrong event": "Otro evento",
  "Choose an event in Setup and prepare it before scanning.": "Elegí un evento en Preparación y descargalo para empezar a escanear.",
  "Gate": "Puerta",
  "Camera is off": "Cámara apagada",
  "Scanner diagnostics": "Diagnóstico del escáner",
  "Recent scans": "Últimas lecturas",
  "Clear": "Borrar historial",
  "Lookup": "Buscar entrada",
  "Switch camera": "Cambiar cámara",
  "Torch": "Linterna",
  "Camera": "Cámara",
  "Automatic (back camera)": "Automática (trasera)",
  "Speed": "Rendimiento",
  "Decoder": "Decodificador",
  "Frames per second": "Fotogramas por segundo",
  "Decode per frame": "Tiempo por fotograma",
  "Last scan: code read → saved": "Última lectura hasta el guardado",
  "Undo admission": "Deshacer ingreso",
  "Order admission result": "Resultado del pedido",
  "Undo pending sync": "Anulación pendiente",
  "Undone": "Ingreso anulado",
  "Start scanning": "Iniciar escaneo",
  "Stop camera": "Detener cámara",
  "Undoing admission…": "Deshaciendo ingreso…",
  "Undo last admission": "Deshacer último ingreso",
  "Undo last admission offline": "Deshacer último ingreso sin conexión",
  "Saving admissions…": "Guardando ingresos…",
  "Synchronizing…": "Sincronizando…",
  "Dismiss — scan next ticket": "Cerrar y escanear otra entrada",
  "Continue scanning": "Seguir escaneando",
  "Unknown type": "Tipo desconocido",
  "The torch could not be switched.": "No se pudo cambiar la linterna.",
  "Local scan history could not be cleared.": "No se pudo borrar el historial.",
  "The original admission was undone. No additional tickets admitted.": "El ingreso original fue anulado. No se registraron otros ingresos.",
  "No eligible tickets remain in this order.": "No quedan entradas disponibles en este pedido.",
  "Ticket availability changed. Confirm the updated count to continue.": "La cantidad disponible cambió. Confirmá el nuevo total.",
  "Additional admissions could not be confirmed. Check the stored scans before trying again.": "No se confirmaron los ingresos adicionales. Revisá el historial antes de reintentar.",
  "No matches — try the holder's full name, or the order reference from the buyer's e-mail.": "Sin resultados. Probá con el nombre completo o la referencia del pedido.",
  "Last admission": "Último ingreso",
  "entry": "ingreso",
  "entries": "ingresos",
  "seconds left": "segundos restantes",
  "Delete all scans stored on this phone?": "¿Borrar todas las lecturas guardadas en este teléfono?",
  "Camera permission denied. Allow it in the phone's settings and try again.": "Activá el permiso de cámara en la configuración del teléfono.",
  "No camera found on this device.": "Este dispositivo no tiene cámara disponible.",
  "The camera is busy (another app is using it).": "Otra aplicación está usando la cámara.",
  "This camera does not support the requested settings.": "La cámara no admite esta configuración.",
  "Could not start the camera. Try again or use lookup.": "No se pudo iniciar la cámara. Reintentá o buscá la entrada.",
  "Could not read the code. Restart the camera or use lookup.": "No se pudo leer el código. Reiniciá la cámara o buscá la entrada.",
  "Manual lookup": "Búsqueda manual",
  "Close": "Cerrar",
  "Find the ticket": "Buscar entrada",
  "Holder name · order reference · ticket code": "Titular · referencia del pedido · código",
  "Search": "Buscar",
  "VOIDED": "ANULADA",
  "Search works offline.": "La búsqueda funciona sin conexión.",
  "Entry sheet": "Confirmar ingresos",
  "Admit 1": "Autorizar 1",
  "Admit": "Autorizar",
  "Cancel": "Cancelar",
  "NOT IN PACK": "ENTRADA FUERA DE LA LISTA",
  "ENTRIES": "INGRESOS",
  "Admissions so far": "Ingresos registrados",
  "of": "de",
  "used": "utilizados",
  "left": "disponibles",
  "Admit all remaining": "Entran todos",
  "You admitted": "Ingresos que registraste",
  "Auto": "Automático",
  "Light": "Claro",
  "Dark": "Oscuro",
  "Theme": "Tema",
  "Conflicts detected on sync": "Ingresos duplicados al sincronizar",
  "Never synced": "Sin sincronizaciones",
  "Last sync": "Última sincronización",
  "this ticket's entries were exceeded — the organizers were alerted.": "se superó el límite de ingresos. Se avisó a la organización.",
  "This phone's admissions are still recorded. Nothing was deleted.": "Los ingresos de este teléfono siguen guardados.",
  "no gate": "sin puerta",
  "unknown staff": "personal sin identificar",
  "ADMITTED": "INGRESO AUTORIZADO",
  "Last entry": "Último ingreso",
  "Not in the pack — flagged": "Entrada fuera de la lista, marcada para revisión",
  "ALL ENTRIES USED": "SIN INGRESOS DISPONIBLES",
  "This ticket was voided": "Esta entrada fue anulada",
  "FORGED": "ENTRADA FALSA",
  "Not a genuine ticket": "La entrada no es auténtica",
  "INVALID CODE": "CÓDIGO INVÁLIDO",
  "Not a Smart Entry ticket": "El código no corresponde a una entrada de Smart Entry",
  "WRONG EVENT": "OTRO EVENTO",
  "Genuine ticket for another event": "Entrada válida para otro evento",
  "NOTHING ADMITTED": "INGRESO CANCELADO",
  "The entry sheet was cancelled": "No se registró ningún ingreso",
  "NOT SAVED": "INGRESO SIN GUARDAR",
  "Could not write to this phone. Do not admit.": "No se pudo guardar el ingreso. No permitas el acceso.",
  "more": "más"
} as const;

export type ScannerLang = "es" | "en";
export type ScannerMessage = keyof typeof spanish;
export function translator(lang: ScannerLang) {
  return (message: ScannerMessage) => lang === "es" ? spanish[message] : message;
}

const Language = createContext<{
  lang: ScannerLang;
  t: ReturnType<typeof translator>;
  changeLanguage: (lang: ScannerLang) => void;
}>({
  lang: "en",
  t: translator("en"),
  changeLanguage: () => {},
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<ScannerLang>("es");
  useEffect(() => {
    try {
      if (localStorage.getItem("scan.language") === "en") {
        void Promise.resolve().then(() => setLang("en"));
      }
    } catch {
      // The switch still works for this visit when storage is unavailable.
    }
  }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  function changeLanguage(next: ScannerLang) {
    setLang(next);
    try { localStorage.setItem("scan.language", next); } catch { /* Session-only preference. */ }
  }
  return <Language.Provider value={{ lang, t: translator(lang), changeLanguage }}>{children}</Language.Provider>;
}

export const useScannerLanguage = () => useContext(Language);
