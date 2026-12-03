#!/usr/bin/env python3
import argparse
import asyncio
import json
import os
import re
import subprocess
import tempfile
import edge_tts

# Tuned presets: avoid extreme pitch shifts (>2Hz) or overly fast rates (>8%) that sound robotic
PRESETS = {
    "ava_cerita": ("en-US-AvaMultilingualNeural", "+1%", "+0Hz", "WordBoundary"),
    "emma_hangat": ("en-US-EmmaMultilingualNeural", "+1%", "+0Hz", "WordBoundary"),
    "brian_casual": ("en-US-BrianMultilingualNeural", "+0%", "+0Hz", "WordBoundary"),
    "andrew_santai": ("en-US-AndrewMultilingualNeural", "+0%", "+0Hz", "SentenceBoundary"),
    "gadis_normal": ("id-ID-GadisNeural", "+1%", "+0Hz", "WordBoundary"),
    "gadis_ceria": ("id-ID-GadisNeural", "+6%", "+2Hz", "WordBoundary"),
    "gadis_misteri": ("id-ID-GadisNeural", "-5%", "-2Hz", "WordBoundary"),
    "ardi_normal": ("id-ID-ArdiNeural", "+0%", "+0Hz", "WordBoundary"),
    "ardi_dramatis": ("id-ID-ArdiNeural", "-5%", "-2Hz", "WordBoundary"),
    "ardi_cepat": ("id-ID-ArdiNeural", "+6%", "+1Hz", "WordBoundary"),
    "yasmin_lembut": ("ms-MY-YasminNeural", "-1%", "+1Hz", "WordBoundary"),
    "osman_tenang": ("ms-MY-OsmanNeural", "-1%", "-1Hz", "WordBoundary"),
    "id-ID-GadisNeural": ("id-ID-GadisNeural", "+1%", "+0Hz", "WordBoundary"),
    "id-ID-ArdiNeural": ("id-ID-ArdiNeural", "+0%", "+0Hz", "WordBoundary"),
}


def shape_natural_text(text):
    t = re.sub(r"\s+", " ", str(text or "")).strip()
    # Convert ellipses/em-dashes into smooth comma-breath pauses for natural cadence
    t = re.sub(r"\s*\.{3,}\s*", "... ", t)
    t = re.sub(r"\s*[—–]\s*", ", ", t)
    return t.strip()


def probe_dur(path):
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=nw=1:nk=1",
            path,
        ],
        timeout=10,
    ).decode().strip()
    return float(out)


async def run_tts(text, voice_key, out_mp3, words_json=None):
    voice, rate_s, pitch_s, pref_boundary = PRESETS.get(
        voice_key, PRESETS["gadis_normal"]
    )
    shaped = shape_natural_text(text)

    boundaries = [pref_boundary]
    if pref_boundary != "SentenceBoundary":
        boundaries.append("SentenceBoundary")

    audio = bytearray()
    words = []
    for b in boundaries:
        try:
            comm = edge_tts.Communicate(
                shaped, voice, rate=rate_s, pitch=pitch_s, boundary=b
            )
            audio = bytearray()
            words = []
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    audio.extend(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    st = chunk["offset"] / 1e7
                    du = chunk["duration"] / 1e7
                    words.append({"start": st, "end": st + du, "text": chunk["text"]})
            if len(audio) > 300:
                break
        except Exception:
            continue

    if not audio:
        raise RuntimeError(f"TTS failed for voice {voice}")

    with tempfile.TemporaryDirectory() as tmp:
        raw_mp3 = os.path.join(tmp, "raw.mp3")
        with open(raw_mp3, "wb") as f:
            f.write(audio)

        # Warm intimate broadcast EQ + gentle compression + clean silence trim
        subprocess.run(
            [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                raw_mp3,
                "-af",
                "silenceremove=start_periods=1:start_silence=0.04:start_threshold=-45dB,"
                "areverse,silenceremove=start_periods=1:start_silence=0.06:start_threshold=-45dB,areverse,"
                "highpass=f=85,equalizer=f=240:width_type=h:w=180:g=2.2,"
                "acompressor=threshold=-18dB:ratio=2.8:attack=10:release=110:makeup=2.5dB",
                "-ar",
                "44100",
                "-ac",
                "2",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                out_mp3,
            ],
            check=True,
            timeout=25,
        )

        dur = probe_dur(out_mp3)
        final_words = []
        if words:
            lead_trim = max(0.0, words[0]["start"] - 0.04)
            for w in words:
                ws = max(0.0, w["start"] - lead_trim)
                we = max(ws + 0.06, min(dur, w["end"] - lead_trim))
                final_words.append(
                    {"start": round(ws, 3), "end": round(we, 3), "text": w["text"]}
                )
        else:
            toks = [t for t in shaped.split() if t]
            tot_c = sum(max(2, len(t)) for t in toks) or 1
            cur = 0.04
            span = max(0.2, dur - 0.08)
            for t in toks:
                wd = span * (max(2, len(t)) / tot_c)
                final_words.append(
                    {"start": round(cur, 3), "end": round(cur + wd, 3), "text": t}
                )
                cur += wd

        if words_json:
            with open(words_json, "w", encoding="utf-8") as wf:
                json.dump(final_words, wf, ensure_ascii=False)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--text", required=True)
    ap.add_argument("--voice", default="gadis_normal")
    ap.add_argument("--out", required=True)
    ap.add_argument("--words", default=None)
    args = ap.parse_args()
    asyncio.run(run_tts(args.text, args.voice, args.out, args.words))


if __name__ == "__main__":
    main()
