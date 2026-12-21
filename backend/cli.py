"""Komut satirindan futbol videosu analiz etme araci."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

from backend.analyzer import AnalysisConfig, AnalysisProgress, FootballTacticalAnalyzer


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="AI Futbol Taktik Analiz - Komut Satiri Araci"
    )
    parser.add_argument("input", type=str, help="Girdi futbol videosu (MP4/MOV)")
    parser.add_argument(
        "-o",
        "--output",
        type=str,
        default="",
        help="Cikti MP4 yolu (varsayilan: <girdi>_taktik.mp4)",
    )
    parser.add_argument(
        "--model",
        type=str,
        default="yolov8n.pt",
        help="Acik kaynak YOLO modeli (varsayilan: yolov8n.pt)",
    )
    parser.add_argument(
        "--conf",
        type=float,
        default=0.25,
        help="Oyuncu tespit guven esigi (0.1 - 0.9)",
    )
    parser.add_argument(
        "--max-width",
        type=int,
        default=1280,
        help="Maksimum cikti genisligi (varsayilan: 1280)",
    )
    parser.add_argument(
        "--max-duration",
        type=float,
        default=0.0,
        help="Maksimum islenecek sure (saniye, 0 = tumu)",
    )
    parser.add_argument("--no-circles", action="store_true", help="Daireleri gizle")
    parser.add_argument("--no-ids", action="store_true", help="Takip numaralarini gizle")
    parser.add_argument("--no-arrows", action="store_true", help="Hareket oklarini gizle")
    parser.add_argument("--no-trails", action="store_true", help="Hareket izlerini gizle")
    parser.add_argument("--no-audio", action="store_true", help="Ses kanalini aktarma")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    in_path = Path(args.input)
    if not in_path.exists():
        print(f"Hata: Girdi dosyasi bulunamadi: {in_path}", file=sys.stderr)
        return 1

    out_path = (
        Path(args.output)
        if args.output
        else in_path.with_name(f"{in_path.stem}_taktik.mp4")
    )

    config = AnalysisConfig(
        model_name=args.model,
        conf_threshold=args.conf,
        max_width=args.max_width,
        max_duration_sec=args.max_duration,
        draw_circles=not args.no_circles,
        draw_ids=not args.no_ids,
        draw_arrows=not args.no_arrows,
        draw_trails=not args.no_trails,
        preserve_audio=not args.no_audio,
    )

    last_pct = -10.0

    def on_progress(p: AnalysisProgress) -> None:
        nonlocal last_pct
        if p.progress_percent - last_pct >= 5.0 or p.progress_percent >= 100.0:
            last_pct = p.progress_percent
            print(
                f"[{p.progress_percent:5.1f}%] {p.message} "
                f"(Aktif: {p.active_players}, Toplam ID: {p.unique_players})",
                flush=True,
            )

    analyzer = FootballTacticalAnalyzer(config)
    result = analyzer.analyze_video(in_path, out_path, on_progress=on_progress)
    print("\n--- ANALIZ OZETI ---")
    print(json.dumps(result.to_dict(), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
