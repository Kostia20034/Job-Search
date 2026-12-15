import { useEffect, useState } from "react";
import { ExtensionDemo } from "./ExtensionDemo";
import { Tour, type TourPlace } from "./Tour";
import { DEMO_DOWNLOAD } from "./links";

// Demo website only: the banner on every screen, the tour, and the
// extension's filling on a sample form (opened by Apply or the tour)
export function DemoLayer({ go }: { go: (place: TourPlace) => void }) {
  const [tour, setTour] = useState(() => !sessionStorage.getItem("demo-tour-seen"));
  const [job, setJob] = useState<{ company?: string; title?: string; platform: string } | null>(null);

  useEffect(() => { if (tour) sessionStorage.setItem("demo-tour-seen", "1"); }, [tour]);
  useEffect(() => {
    const open = (e: Event) => setJob((e as CustomEvent).detail);
    window.addEventListener("demo-open-job", open);
    return () => window.removeEventListener("demo-open-job", open);
  }, []);

  const sampleJob = () => {
    const card = document.querySelector(".job");
    setJob({
      company: card?.querySelector(".company")?.textContent ?? undefined,
      title: card?.querySelector(".title")?.textContent ?? undefined,
      platform: "site"
    });
  };

  return (
    <>
      <div className="demo-site-banner">
        <span>🎮 <b>Demo</b> · a made-up student, real job postings · nothing is sent or saved</span>
        <span className="row">
          <button className="ghost small-button" onClick={() => setTour(true)}>▶ Tutorial</button>
          <a className="button primary small-button" href={DEMO_DOWNLOAD} target="_blank" rel="noopener">Get the full version</a>
        </span>
      </div>
      <Tour go={go} open={tour} setOpen={setTour} onExtension={sampleJob} />
      {job && <ExtensionDemo job={job} onClose={() => setJob(null)} />}
    </>
  );
}
