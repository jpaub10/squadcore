// 🎵 Canción del perfil/muro: tarjeta con portada y ▶. Al tocarla se reproduce (YouTube) para quien visita.
import { useState } from "react";
import { youtubeEmbedUrl } from "../lib/cinema-player";
import type { WallSong as Song } from "../lib/types";

export function WallSongCard({ song, compact }: { song: Song; compact?: boolean }) {
  const [on, setOn] = useState(false);
  const src = `${youtubeEmbedUrl(song.yt)}&autoplay=1&controls=1&start=${song.start || 0}`;
  return (
    <div className={`sc-wall-song overflow-hidden rounded-xl border border-line bg-panel2/70 ${compact ? "text-xs" : "text-sm"}`}>
      <div className="flex items-center gap-2 p-1.5">
        <button className="relative shrink-0 overflow-hidden rounded-lg" onClick={() => setOn(!on)} title={on ? "Parar" : "Escuchar"} aria-label={on ? "Parar la canción" : "Escuchar la canción"}>
          <img src={`https://i.ytimg.com/vi/${song.yt}/mqdefault.jpg`} alt="" className={`${compact ? "h-10 w-16" : "h-12 w-20"} object-cover ${on ? "sc-wall-song-spin" : ""}`} />
          <span className="absolute inset-0 flex items-center justify-center bg-shade/35 text-lg text-onmedia">{on ? "⏸" : "▶"}</span>
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] tracking-wider text-mute uppercase">🎵 Canción del perfil</div>
          <div className="truncate font-medium">{song.title || "Canción de YouTube"}</div>
          {song.author && <div className="truncate text-[11px] text-mute">{song.author}</div>}
        </div>
        {on && <span className="sc-eq mr-1" aria-hidden><i /><i /><i /></span>}
      </div>
      {/* reproductor real, pequeño (YouTube exige que se vea): solo existe mientras suena */}
      {on && (
        <iframe
          className="block aspect-video w-full border-0"
          src={src}
          title={song.title || "Canción"}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
    </div>
  );
}
