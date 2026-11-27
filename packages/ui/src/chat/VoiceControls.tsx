"use client";
import { useEffect, useState } from "react";
import { Mic, MicOff, Square, Volume2, VolumeX } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "../components/Button";

export type VoiceStatus = "idle" | "listening" | "processing" | "unavailable";

export type VoiceControlsProps = {
  status: VoiceStatus;
  onStart?: () => void;
  onStop?: () => void;
  /** Leitura das respostas em voz alta (opcional). */
  readAloud?: boolean;
  onReadAloudChange?: (value: boolean) => void;
  className?: string;
};

function Timer() {
  const [s, setS] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setS((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="tabular-nums">{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}</span>;
}

/**
 * Controles de voz. Apenas a interface: a captura/transcrição é fornecida
 * pelo módulo via callbacks, para trocar o provedor sem mudar a UI.
 */
export function VoiceControls({ status, onStart, onStop, readAloud, onReadAloudChange, className }: VoiceControlsProps) {
  return (
    <div className={cn("flex items-center gap-1", className)}>
      {onReadAloudChange && (
        <IconButton
          label={readAloud ? "Desativar leitura em voz alta" : "Ler respostas em voz alta"}
          aria-pressed={!!readAloud}
          icon={readAloud ? <Volume2 size={18} className="text-fg" /> : <VolumeX size={18} />}
          onClick={() => onReadAloudChange(!readAloud)}
        />
      )}

      {status === "listening" ? (
        <button
          type="button"
          onClick={onStop}
          aria-label="Parar gravação"
          className="inline-flex h-9 items-center gap-2 rounded-md border border-brand-line bg-brand-soft px-2.5 text-xs text-fg focus-visible:focus-ring"
        >
          <span className="flex h-4 items-end gap-[2px]" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="w-[3px] h-full origin-bottom rounded-full bg-brand animate-level" style={{ animationDelay: `${i * 0.12}s` }} />
            ))}
          </span>
          <Timer />
          <Square size={12} className="fill-current" />
        </button>
      ) : (
        <IconButton
          label={status === "unavailable" ? "Voz indisponível neste dispositivo" : "Falar"}
          icon={status === "unavailable" ? <MicOff size={18} /> : <Mic size={18} />}
          disabled={status === "unavailable"}
          loading={status === "processing"}
          onClick={onStart}
        />
      )}
    </div>
  );
}
