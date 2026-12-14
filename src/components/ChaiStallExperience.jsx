import React, { useEffect, useState } from "react";
import { Maximize2 } from "lucide-react";
import TeaStallScene3D from "./TeaStallScene3D";

/**
 * Inline card: 3D city tea stall preview + daily Morning / Afternoon entry below.
 * "Full View" opens the same 3D world in a true full-screen overlay (Esc / Close to exit).
 * All data props are passed straight through - nothing about your data changes.
 */
function QuickAddButtons({ lang, todayMorning, todayAfternoon, onQuickAddMorning, onQuickAddAfternoon, dense = false }) {
  const en = lang === "en";
  const pad = dense ? "px-3 py-2" : "px-4 py-3";
  return (
    <div className={`grid ${dense ? "grid-cols-2 gap-2" : "grid-cols-1 sm:grid-cols-2 gap-3"}`}>
      <button
        type="button"
        onClick={onQuickAddMorning}
        className={`group flex items-center justify-between ${pad} rounded-2xl bg-gradient-to-r from-orange-500/25 to-amber-500/15 hover:from-orange-500/40 hover:to-amber-500/30 border border-orange-400/40 shadow-lg transition-all hover:-translate-y-0.5 active:translate-y-0 text-left backdrop-blur-md`}
      >
        <div>
          <div className="text-xs font-bold text-orange-200">🌅 {en ? "Morning Chai" : "સવારની ચા"}</div>
          <div className="text-base sm:text-lg font-black text-white">
            {todayMorning} {en ? "Cups Today" : "કપ આજે"}
          </div>
        </div>
        <span className="w-9 h-9 rounded-xl bg-orange-500 group-hover:bg-orange-400 text-stone-950 font-black text-lg flex items-center justify-center shadow-md">+1</span>
      </button>

      <button
        type="button"
        onClick={onQuickAddAfternoon}
        className={`group flex items-center justify-between ${pad} rounded-2xl bg-gradient-to-r from-sky-500/25 to-cyan-500/15 hover:from-sky-500/40 hover:to-cyan-500/30 border border-sky-400/40 shadow-lg transition-all hover:-translate-y-0.5 active:translate-y-0 text-left backdrop-blur-md`}
      >
        <div>
          <div className="text-xs font-bold text-sky-200">☀️ {en ? "Afternoon Chai" : "બપોરની ચા"}</div>
          <div className="text-base sm:text-lg font-black text-white">
            {todayAfternoon} {en ? "Cups Today" : "કપ આજે"}
          </div>
        </div>
        <span className="w-9 h-9 rounded-xl bg-sky-400 group-hover:bg-sky-300 text-stone-950 font-black text-lg flex items-center justify-center shadow-md">+1</span>
      </button>
    </div>
  );
}

export default function ChaiStallExperience({
  monthCups = 0,
  canEdit = true,
  onQuickAddMorning,
  onQuickAddAfternoon,
  ...sceneProps // vendorName, officeName, monthLabel, todayMorning, todayAfternoon, morningTotal, ... lang
}) {
  const [full, setFull] = useState(true);
  const { lang = "en", todayMorning = 0, todayAfternoon = 0 } = sceneProps;
  const showAdd = canEdit && onQuickAddMorning && onQuickAddAfternoon;
  const addProps = { lang, todayMorning, todayAfternoon, onQuickAddMorning, onQuickAddAfternoon };

  // lock page scroll while fullscreen
  useEffect(() => {
    if (!full) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [full]);

  if (full) {
    return (
      <div className="fixed inset-0 z-[100] bg-stone-950">
        <TeaStallScene3D
          key="full"
          {...sceneProps}
          fullscreen
          onClose={() => setFull(false)}
          onSwitchToEntry={() => {
            setFull(false);
            sceneProps.onSwitchToEntry?.();
          }}
        />
        {showAdd && (
          <div className="absolute left-1/2 -translate-x-1/2 bottom-20 sm:bottom-[4.5rem] w-[min(94vw,560px)] z-10">
            <QuickAddButtons {...addProps} dense />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 no-print">
      <TeaStallScene3D key="inline" {...sceneProps} compact onOpenFull={() => setFull(true)} />

      <div className="rounded-3xl bg-gradient-to-br from-stone-950 via-amber-950 to-stone-900 border border-amber-700/40 p-4 sm:p-5 text-white shadow-xl">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              {lang === "en" ? "Daily Entry" : "રોજની એન્ટ્રી"}
            </div>
            <div className="text-sm text-amber-100/80">
              {lang === "en" ? "Month total" : "માસિક કુલ"}: <b className="text-white">{monthCups}</b> {lang === "en" ? "cups" : "કપ"}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFull(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-amber-100"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            {lang === "en" ? "Full View" : "ફુલ વ્યૂ"}
          </button>
        </div>
        {showAdd && <QuickAddButtons {...addProps} />}
      </div>
    </div>
  );
}
