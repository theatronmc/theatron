"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { theatronMark as brandMarkAsset } from "@/components/ui/assets";

export function BrandLoader() {
  const t = useTranslations("Common");
  const [motionAllowed, setMotionAllowed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const playAnimation = motionAllowed && !videoFailed;

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setMotionAllowed(!query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  return (
    <div
      className="bg-background fixed inset-0 z-50 flex items-center justify-center"
      role="status"
      aria-label={t("loading")}
    >
      {/* Screen blending drops the clip's black field; the mask hides its glow, which reaches both side edges. */}
      <video
        key={playAnimation ? "animation" : "poster"}
        src={playAnimation ? "/mini-clips/app/loading.mp4" : undefined}
        poster={brandMarkAsset.src}
        autoPlay={playAnimation}
        onError={() => setVideoFailed(true)}
        loop
        muted
        playsInline
        className="aspect-video w-[min(340px,60vw)] object-contain mix-blend-screen [mask-image:linear-gradient(to_right,transparent,black_18%,black_82%,transparent)]"
      />
    </div>
  );
}
