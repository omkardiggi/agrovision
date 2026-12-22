"use client";
import { LocateFixed } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { Button } from "./ui/button";
import { Input } from "./ui/form";
import { ErrorNote } from "./ui/misc";

type LL = [number, number];

/** Reads the position of the phone once. Nothing is sent anywhere by this hook. */
export function useGps() {
  const [gps, setGps] = useState<{ acc?: number; bad?: boolean; busy?: boolean }>({});
  const here = (then: (p: LL) => void) => {
    if (!navigator.geolocation) return setGps({ bad: true });
    setGps({ busy: true });
    navigator.geolocation.getCurrentPosition((p) => { setGps({ acc: Math.round(p.coords.accuracy) }); then([p.coords.longitude, p.coords.latitude]); }, () => setGps({ bad: true }), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  };
  return { gps, here };
}

export function PlaceSearch({ go, gps, here }: { go: (p: LL) => void } & ReturnType<typeof useGps>) {
  const { t, lang } = useI18n();
  const [q, setQ] = useState("");
  const [places, setPlaces] = useState<{ name: string; region: string; lat: number; lon: number }[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const search = async () => { if (q.trim().length < 2) return; setError(null); try { setPlaces(await api(`/geocode?q=${encodeURIComponent(q.trim())}&lang=${lang}`)); } catch (e) { setError(e as ApiError); } };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Input className="min-w-52 flex-1" aria-label={t("fm.search")} placeholder={t("fm.search")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} />
        <Button variant="outline" onClick={search}>{t("f.search")}</Button>
        <Button variant="outline" busy={gps.busy} onClick={() => here(go)}>{!gps.busy && <LocateFixed aria-hidden />}{t("fm.my_location")}</Button>
      </div>
      {error && <ErrorNote error={error} />}
      {places && (places.length ? <ul className="rounded-field border border-line">{places.map((p) => <li key={`${p.lat},${p.lon}`}><button type="button" className="w-full px-3 py-2 text-left hover:bg-emerald-soft" onClick={() => { go([p.lon, p.lat]); setPlaces(null); }}><b className="font-medium">{p.name}</b> <span className="text-muted">{p.region}</span></button></li>)}</ul> : <p className="text-muted">{t("fm.no_place")}</p>)}
    </>
  );
}
