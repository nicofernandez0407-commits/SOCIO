import React from 'react';

export type SocioIconId =
  | 'close'
  | 'conversation'
  | 'send'
  | 'speaker'
  | 'mic'
  | 'history_more'
  | 'socio_face'
  | 'memory'
  | 'ember'
  | 'palette_catalog'
  | 'settings'
  | 'users'
  | 'user_check'
  | 'plus'
  | 'edit'
  | 'trash'
  | 'search'
  | 'download'
  | 'hardware'
  | 'lock'
  | 'check'
  | 'play'
  | 'stop'
  | 'reset'
  | 'sync'
  | 'chat_group'
  | 'camera'
  | 'pip'
  | 'voice_id';

export type SocioIconVariant = 'outline' | 'filled' | 'duotone';

export type SocioIconCategory =
  | 'Navegación'
  | 'Conversación'
  | 'SOCIO'
  | 'Administración'
  | 'Estados';

export interface SocioIconMeta {
  id: SocioIconId;
  name: string;
  category: SocioIconCategory;
  description: string;
  variants: SocioIconVariant[];
  sizes: number[];
}

export const SOCIO_ICON_CATALOG: SocioIconMeta[] = [
  {
    id: 'socio_face',
    name: 'Cara de SOCIO',
    category: 'SOCIO',
    description: 'Emblema minimalista oficial: dos ojos ovalados blancos y boca curva sin pupilas ni cejas.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'memory',
    name: 'Memoria de Grupo',
    category: 'SOCIO',
    description: 'Nodos orgánicos conectados que representan memoria colectiva y privada.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'ember',
    name: 'Brasa Digital',
    category: 'SOCIO',
    description: 'Indicador simbólico del comportamiento autónomo de cigarro y reposo.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'conversation',
    name: 'Conversación',
    category: 'Conversación',
    description: 'Abre el cajón unificado de voz, transcripción y texto.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'send',
    name: 'Enviar Mensaje',
    category: 'Conversación',
    description: 'Envía texto directo al cerebro conversacional de SOCIO.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'speaker',
    name: 'Reproducir Voz',
    category: 'Conversación',
    description: 'Sintetiza o reproduce audio hablado por Gemini TTS / Live.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'mic',
    name: 'Micrófono Live',
    category: 'Conversación',
    description: 'Captura de audio en tiempo real con VAD adaptativo.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'history_more',
    name: 'Cargar Anteriores',
    category: 'Conversación',
    description: 'Recupera páginas previas del historial mediante cursor.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'close',
    name: 'Cerrar',
    category: 'Navegación',
    description: 'Cierra cajones, avisos o modales con gesto limpio.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'search',
    name: 'Buscar Recuerdos',
    category: 'Navegación',
    description: 'Búsqueda semántica híbrida por significado y embeddings.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'download',
    name: 'Instalar PWA',
    category: 'Navegación',
    description: 'Instalación directa de SOCIO como app autónoma.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'palette_catalog',
    name: 'Catálogo de Iconos',
    category: 'Administración',
    description: 'Inspector interno del sistema visual unificado de SOCIO.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'settings',
    name: 'Ajustes',
    category: 'Administración',
    description: 'Configuración de grupo, voz, carácter y dispositivo Waveshare.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'users',
    name: 'Sala del Grupo',
    category: 'Administración',
    description: 'Ámbito colectivo compartido por los siete colegas.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'user_check',
    name: 'Colega Activo',
    category: 'Administración',
    description: 'Perfil individual verificado con aislamiento de memoria privada.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'plus',
    name: 'Añadir',
    category: 'Administración',
    description: 'Registra un nuevo integrante o recuerdo manual.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'edit',
    name: 'Corregir',
    category: 'Administración',
    description: 'Edición directa de un recuerdo almacenado.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'trash',
    name: 'Olvidar / Eliminar',
    category: 'Administración',
    description: 'Olvido explícito con registro de consentimiento o baja de perfil.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'hardware',
    name: 'Hardware Waveshare',
    category: 'Estados',
    description: 'Placa ESP32-S3-Touch-AMOLED-1.75C y dispositivos vinculados.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'lock',
    name: 'Privado',
    category: 'Estados',
    description: 'Bloqueo estricto de memoria y conversación personal.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'check',
    name: 'Confirmar',
    category: 'Estados',
    description: 'Validación afirmativa de cambios o permisos.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'play',
    name: 'Ejecutar Prueba',
    category: 'Estados',
    description: 'Lanza una prueba controlada de voz o secuencia autónoma.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'stop',
    name: 'Interrumpir',
    category: 'Estados',
    description: 'Detiene de inmediato una acción activa.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'reset',
    name: 'Restablecer',
    category: 'Estados',
    description: 'Vuelve a los valores calibrados por defecto.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'sync',
    name: 'Sincronización Cloud',
    category: 'Estados',
    description: 'Estado de cola duradera y replicación con Supabase.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'chat_group',
    name: 'Chat de colegas',
    category: 'Conversación',
    description: 'Sala global con todo el grupo y privados 1 a 1.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'camera',
    name: 'Enséñale algo',
    category: 'Conversación',
    description: 'Hacer una foto para que SOCIO opine.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'pip',
    name: 'Ventanita flotante',
    category: 'Navegación',
    description: 'Sacar a SOCIO a una ventana encima de todo.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
  {
    id: 'voice_id',
    name: 'Huella de voz',
    category: 'Administración',
    description: 'Grabar tu voz para que SOCIO te reconozca en grupo.',
    variants: ['outline', 'filled', 'duotone'],
    sizes: [16, 20, 24, 32],
  },
];

interface SocioIconProps {
  name: SocioIconId;
  size?: number;
  variant?: SocioIconVariant;
  className?: string;
  strokeWidth?: number;
}

export const SocioIcon: React.FC<SocioIconProps> = ({
  name,
  size = 20,
  variant = 'outline',
  className = '',
  strokeWidth = 1.8,
}) => {
  const isFilled = variant === 'filled';
  const isDuotone = variant === 'duotone';
  const duoFill = isDuotone ? 'rgba(255, 121, 0, 0.24)' : isFilled ? 'currentColor' : 'none';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`.trim()}
      aria-hidden="true"
    >
      {name === 'close' && (
        <>
          {isDuotone && <circle cx="12" cy="12" r="9" fill={duoFill} stroke="none" />}
          <path d="M6.5 6.5L17.5 17.5" />
          <path d="M17.5 6.5L6.5 17.5" />
        </>
      )}

      {name === 'conversation' && (
        <path
          d="M5 6.5C5 5.4 5.9 4.5 7 4.5H17C18.1 4.5 19 5.4 19 6.5V14C19 15.1 18.1 16 17 16H10.2L6 19.5V16H7C5.9 16 5 15.1 5 14V6.5Z"
          fill={duoFill}
        />
      )}

      {name === 'send' && (
        <path d="M20.5 3.5L10.5 13.5M20.5 3.5L14 20.5L10.5 13.5L3.5 10L20.5 3.5Z" fill={duoFill} />
      )}

      {name === 'speaker' && (
        <>
          <path d="M11 5.5L6.5 9H3.5V15H6.5L11 18.5V5.5Z" fill={duoFill} />
          <path d="M15.2 9.2C16.2 10.2 16.2 13.8 15.2 14.8" />
          <path d="M18 6.8C20.2 9.2 20.2 14.8 18 17.2" />
        </>
      )}

      {name === 'mic' && (
        <>
          <rect x="9" y="3.5" width="6" height="10" rx="3" fill={duoFill} />
          <path d="M5.5 11.5C5.5 15.1 8.4 17.5 12 17.5C15.6 17.5 18.5 15.1 18.5 11.5" />
          <path d="M12 17.5V21" />
        </>
      )}

      {name === 'history_more' && (
        <>
          {isDuotone && <circle cx="12" cy="12" r="8.5" fill={duoFill} stroke="none" />}
          <path d="M12 7V12L15 14" />
          <path d="M4.5 11.5C4.8 7.3 8.2 4 12.4 4C16.8 4 20 7.6 20 12C20 16.4 16.4 20 12 20C9 20 6.4 18.4 5 16" />
          <path d="M4.5 7.5V11.5H8.5" />
        </>
      )}

      {name === 'socio_face' && (
        <>
          <rect x="2.5" y="2.5" width="19" height="19" rx="6" fill={isDuotone ? duoFill : 'none'} />
          <ellipse cx="8.8" cy="10" rx="1.6" ry="2.4" fill="currentColor" stroke="none" />
          <ellipse cx="15.2" cy="10" rx="1.6" ry="2.4" fill="currentColor" stroke="none" />
          <path d="M8.2 15.6C10.5 17.2 13.8 17.1 16.2 14.8" />
        </>
      )}

      {name === 'memory' && (
        <>
          <circle cx="12" cy="12" r="8.5" fill={duoFill} />
          <circle cx="9" cy="9.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="15.2" cy="9.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="12" cy="15" r="1.4" fill="currentColor" stroke="none" />
          <path d="M10.2 10.4L13.8 10.4M9.7 10.8L11.3 13.8M14.3 10.8L12.7 13.8" />
        </>
      )}

      {name === 'ember' && (
        <path
          d="M12.2 3.2C14.8 6.4 17.8 9.2 17.8 13.2C17.8 16.9 15.2 19.8 12 19.8C8.8 19.8 6.2 16.9 6.2 13.2C6.2 10.9 7.4 8.8 8.8 7.5C8.9 9.5 10.2 10.4 11.2 10.4C10.6 8.2 11.2 5.4 12.2 3.2Z"
          fill={duoFill}
        />
      )}

      {name === 'palette_catalog' && (
        <>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" fill={duoFill} />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" fill={isFilled ? 'currentColor' : 'none'} />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" fill={isFilled ? 'currentColor' : 'none'} />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.8" fill={duoFill} />
        </>
      )}

      {name === 'settings' && (
        <>
          <circle cx="12" cy="12" r="3" fill={duoFill} />
          <path d="M12 3.5V5.6M12 18.4V20.5M3.5 12H5.6M18.4 12H20.5M6 6L7.5 7.5M16.5 16.5L18 18M18 6L16.5 7.5M7.5 16.5L6 18" />
          <circle cx="12" cy="12" r="6.4" />
        </>
      )}

      {name === 'camera' && (
        <>
          <path d="M4 8.5C4 7.4 4.9 6.5 6 6.5H8L9.5 4.5H14.5L16 6.5H18C19.1 6.5 20 7.4 20 8.5V17C20 18.1 19.1 19 18 19H6C4.9 19 4 18.1 4 17V8.5Z" fill={duoFill} />
          <circle cx="12" cy="12.5" r="3.5" />
        </>
      )}

      {name === 'pip' && (
        <>
          <rect x="3.5" y="5" width="17" height="14" rx="2" />
          <rect x="11.5" y="11.5" width="7" height="5.5" rx="1.2" fill={isDuotone || isFilled ? duoFill : 'currentColor'} stroke="none" />
        </>
      )}

      {name === 'voice_id' && (
        <>
          <path d="M4 12H5.5M8 8.5V15.5M11 6V18M14 9V15M17 7.5V16.5M20 12H18.5" />
        </>
      )}

      {name === 'chat_group' && (
        <>
          <path
            d="M3.5 6.2C3.5 5.2 4.3 4.4 5.3 4.4H13.2C14.2 4.4 15 5.2 15 6.2V11.3C15 12.3 14.2 13.1 13.2 13.1H8.4L5.3 15.7V13.1C4.3 13.1 3.5 12.3 3.5 11.3V6.2Z"
            fill={duoFill}
          />
          <path d="M17.6 8.6H18.7C19.7 8.6 20.5 9.4 20.5 10.4V15.3C20.5 16.3 19.7 17.1 18.7 17.1V19.6L15.7 17.1H11.4C10.4 17.1 9.6 16.3 9.6 15.3V15.2" />
        </>
      )}

      {name === 'users' && (
        <>
          <circle cx="9.2" cy="8.5" r="2.8" fill={duoFill} />
          <path d="M4.2 18.5C4.5 15.6 6.6 14 9.2 14C11.8 14 13.9 15.6 14.2 18.5" />
          <circle cx="15.8" cy="9.2" r="2.1" />
          <path d="M15.4 14.3C17.6 14.5 19.3 15.9 19.8 18.5" />
        </>
      )}

      {name === 'user_check' && (
        <>
          <circle cx="9.5" cy="8.2" r="3.1" fill={duoFill} />
          <path d="M4 18.8C4.4 15.6 6.6 13.8 9.5 13.8C12.1 13.8 14.2 15.2 14.8 18" />
          <path d="M15.8 12.2L17.6 14L20.8 10.2" />
        </>
      )}

      {name === 'plus' && (
        <>
          {isDuotone && <circle cx="12" cy="12" r="8.5" fill={duoFill} stroke="none" />}
          <path d="M12 5.5V18.5" />
          <path d="M5.5 12H18.5" />
        </>
      )}

      {name === 'edit' && (
        <>
          <path d="M14.8 4.8L19.2 9.2L9.2 19.2H4.8V14.8L14.8 4.8Z" fill={duoFill} />
          <path d="M12.8 6.8L17.2 11.2" />
        </>
      )}

      {name === 'trash' && (
        <>
          <path d="M4.5 6.8H19.5" />
          <path d="M9.2 6.8V4.5H14.8V6.8" />
          <path d="M6.8 6.8L7.6 19C7.7 19.6 8.2 20 8.8 20H15.2C15.8 20 16.3 19.6 16.4 19L17.2 6.8" fill={duoFill} />
          <path d="M10.2 10.6V16.2M13.8 10.6V16.2" />
        </>
      )}

      {name === 'search' && (
        <>
          <circle cx="10.8" cy="10.8" r="6.2" fill={duoFill} />
          <path d="M15.4 15.4L19.8 19.8" />
        </>
      )}

      {name === 'download' && (
        <>
          {isDuotone && <rect x="4" y="15" width="16" height="4.5" rx="1.5" fill={duoFill} stroke="none" />}
          <path d="M12 4.5V14.8" />
          <path d="M7.8 10.8L12 15L16.2 10.8" />
          <path d="M4.8 16.2V18.5C4.8 19.1 5.3 19.5 5.9 19.5H18.1C18.7 19.5 19.2 19.1 19.2 18.5V16.2" />
        </>
      )}

      {name === 'hardware' && (
        <>
          <rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill={duoFill} />
          <rect x="10" y="10" width="4" height="4" rx="0.8" />
          <path d="M9.5 3.5V6.5M14.5 3.5V6.5M9.5 17.5V20.5M14.5 17.5V20.5M3.5 9.5H6.5M3.5 14.5H6.5M17.5 9.5H20.5M17.5 14.5H20.5" />
        </>
      )}

      {name === 'lock' && (
        <>
          <rect x="5.2" y="10.5" width="13.6" height="9.2" rx="2.2" fill={duoFill} />
          <path d="M8.2 10.5V7.8C8.2 5.7 9.9 4 12 4C14.1 4 15.8 5.7 15.8 7.8V10.5" />
          <circle cx="12" cy="15" r="1" fill="currentColor" stroke="none" />
        </>
      )}

      {name === 'check' && (
        <>
          {isDuotone && <circle cx="12" cy="12" r="8.5" fill={duoFill} stroke="none" />}
          <path d="M5.5 12.6L9.8 16.8L18.5 7.4" />
        </>
      )}

      {name === 'play' && (
        <polygon points="7,5.2 18.5,12 7,18.8" fill={duoFill} />
      )}

      {name === 'stop' && (
        <rect x="6" y="6" width="12" height="12" rx="2" fill={duoFill} />
      )}

      {name === 'reset' && (
        <>
          {isDuotone && <circle cx="12" cy="12" r="8" fill={duoFill} stroke="none" />}
          <path d="M4.8 10.5C5.6 6.8 8.9 4.2 12.8 4.4C16.8 4.6 19.8 8 19.8 12C19.8 16.2 16.3 19.6 12 19.6C9 19.6 6.4 17.9 5.1 15.4" />
          <path d="M4.5 6.2V10.6H8.9" />
        </>
      )}

      {name === 'sync' && (
        <>
          {isDuotone && <circle cx="12" cy="12" r="8" fill={duoFill} stroke="none" />}
          <path d="M18.5 8.5C17.2 5.9 14.5 4.4 11.4 4.6C8.1 4.9 5.5 7.2 4.8 10.4" />
          <path d="M19 4.8V8.8H15" />
          <path d="M5.5 15.5C6.8 18.1 9.5 19.6 12.6 19.4C15.9 19.1 18.5 16.8 19.2 13.6" />
          <path d="M5 19.2V15.2H9" />
        </>
      )}
    </svg>
  );
};
