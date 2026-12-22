"""Gercek 3D oyuncu koordinatlarindan otomatik Turkce taktik pozisyon anlatimi uretir."""

from __future__ import annotations

import math
from typing import Any


def _zone_name_tr(x_m: float, z_m: float) -> str:
    if x_m <= 24.0 or x_m >= 81.0:
        if 18.0 <= z_m <= 50.0:
            return "ceza sahası çevresinde"
        return "hücum kanadında"
    if z_m < 21.0:
        return "sol kanatta"
    if z_m > 47.0:
        return "sağ kanatta"
    return "orta saha merkezinde"


def generate_tactical_commentary(
    frames: list[dict[str, Any]],
    duration_sec: float,
    custom_title: str = "",
) -> dict[str, Any]:
    """Takip edilen gercek oyuncu ve top hareketlerinden zaman damgali Turkce anlatim cikarir.

    Not: Oyuncu isimleri icin {p:<id>} yer tutucusu kullanilir; boylece arayuzde kullanici
    #17 yerine 'Vlahovic' yazdiginda tum taktik anlatim cumleleri aninda gercek isimle guncellenir!
    """
    if not frames or duration_sec <= 0:
        return {
            "headline": custom_title or "Pozisyon Analizi",
            "beats": [
                {
                    "start": 0.0,
                    "end": max(1.0, duration_sec or 5.0),
                    "tag": "ANALİZ",
                    "text": "Oyuncu hareketleri ve saha yerleşimi takip ediliyor.",
                    "focus_player_id": None,
                }
            ],
            "key_players": [],
        }

    # Her oyuncu icin toplam gorunurluk, hiz, yer degistirme ve takim istatistigi topla
    stats: dict[int, dict[str, Any]] = {}
    team_dx = {0: 0.0, 1: 0.0}
    team_counts = {0: 0, 1: 0}

    for fr in frames:
        for p in fr.get("players", []):
            pid = int(p["id"])
            team = int(p.get("team", 0))
            vx = float(p.get("vx", 0.0))
            vz = float(p.get("vz", 0.0))
            spd = math.hypot(vx, vz)
            x = float(p["x"])
            z = float(p["z"])

            st = stats.get(pid)
            if st is None:
                st = {
                    "id": pid,
                    "team": team,
                    "frames": 0,
                    "max_speed": 0.0,
                    "sum_speed": 0.0,
                    "first_x": x,
                    "first_z": z,
                    "last_x": x,
                    "last_z": z,
                    "peak_t": float(fr.get("t", 0.0)),
                    "peak_x": x,
                    "peak_z": z,
                }
                stats[pid] = st

            st["frames"] += 1
            st["team"] = team
            st["sum_speed"] += spd
            st["last_x"] = x
            st["last_z"] = z
            if spd > st["max_speed"]:
                st["max_speed"] = spd
                st["peak_t"] = float(fr.get("t", 0.0))
                st["peak_x"] = x
                st["peak_z"] = z

            team_dx[team] = team_dx.get(team, 0.0) + vx
            team_counts[team] = team_counts.get(team, 0) + 1

    # En belirgin oyunculari sirala (ekranda kalma + hareketlilik)
    ranked = sorted(
        stats.values(),
        key=lambda s: (s["frames"] * 0.6 + s["max_speed"] * 4.0),
        reverse=True,
    )
    key_players = [
        {
            "id": s["id"],
            "team": s["team"],
            "frames": s["frames"],
            "max_speed": round(s["max_speed"], 1),
        }
        for s in ranked[:12]
    ]

    if not ranked:
        return {
            "headline": custom_title or "Pozisyon Analizi",
            "beats": [
                {
                    "start": 0.0,
                    "end": round(duration_sec, 2),
                    "tag": "ANALİZ",
                    "text": "Sahadaki oyuncu dizilimi inceleniyor.",
                    "focus_player_id": None,
                }
            ],
            "key_players": [],
        }

    # Hucum yapan takimi ve yonu belirle
    avg_dx_0 = team_dx[0] / max(1, team_counts[0])
    avg_dx_1 = team_dx[1] / max(1, team_counts[1])
    net_dir_x = avg_dx_0 + avg_dx_1
    attacking_right = net_dir_x >= 0
    dir_word = "sağ kaleye" if attacking_right else "sol kaleye"

    # En hizli sprint atan oyuncuyu (kilit kosucu) ve ikinci destek oyuncusunu bul
    sprinter = max(ranked[:8], key=lambda s: s["max_speed"])
    support = next(
        (s for s in ranked if s["id"] != sprinter["id"] and s["team"] == sprinter["team"]),
        ranked[1] if len(ranked) > 1 else sprinter,
    )
    defender = next(
        (s for s in ranked if s["team"] != sprinter["team"]),
        None,
    )

    # Klibi 3 anlamli taktik faza bol: 1) Kurulum/Dizilim, 2) Kilit Kosu/Gecis, 3) Sonuc/Baski
    t1 = round(duration_sec * 0.34, 2)
    t2 = round(duration_sec * 0.68, 2)
    t_end = round(duration_sec, 2)

    start_zone = _zone_name_tr(sprinter["first_x"], sprinter["first_z"])
    peak_zone = _zone_name_tr(sprinter["peak_x"], sprinter["peak_z"])
    end_zone = _zone_name_tr(sprinter["last_x"], sprinter["last_z"])

    att_team_label = "Takım A" if sprinter["team"] == 0 else "Takım B"
    def_team_label = "Takım B" if sprinter["team"] == 0 else "Takım A"

    # Faz 1: Pozisyon baslangici
    beat1_text = (
        f"{att_team_label}, {start_zone} oyunu kuruyor; "
        f"{{p:{support['id']}}} ve {{p:{sprinter['id']}}} {dir_word} pozisyon alıyor."
        if support["id"] != sprinter["id"]
        else f"{att_team_label}, {start_zone} {dir_word} hücum yerleşimine geçiyor."
    )

    # Faz 2: Kilit hareket / savunma arkasi kosu
    if defender is not None:
        beat2_text = (
            f"{{p:{sprinter['id']}}}, {{p:{defender['id']}}} karşısında "
            f"{peak_zone} hızlanarak boş alana sprint atıyor."
        )
    else:
        beat2_text = (
            f"{{p:{sprinter['id']}}} {peak_zone} temposunu artırıp savunma arkasına sarkıyor."
        )

    # Faz 3: Pozisyon sonucu / bolgesel yogunluk
    last_frame_players = frames[-1].get("players", [])
    att_cnt = sum(1 for p in last_frame_players if int(p.get("team", 0)) == sprinter["team"])
    def_cnt = max(0, len(last_frame_players) - att_cnt)
    if att_cnt > def_cnt and att_cnt >= 2:
        beat3_text = (
            f"{end_zone.capitalize()} {att_cnt}'e {def_cnt} sayısal üstünlük kuruluyor; "
            f"{{p:{sprinter['id']}}} tehlikeli pas kanalında."
        )
    else:
        beat3_text = (
            f"{def_team_label} {end_zone} savunma hattını kapatmaya çalışırken "
            f"{{p:{sprinter['id']}}} kritik noktada kalıyor."
        )

    auto_headline = custom_title.strip() or f"{peak_zone.capitalize()} hızlı geçiş"

    return {
        "headline": auto_headline,
        "attacking_team": sprinter["team"],
        "attacking_right": attacking_right,
        "beats": [
            {
                "start": 0.0,
                "end": t1,
                "tag": "KURULUM",
                "text": beat1_text,
                "focus_player_id": support["id"],
            },
            {
                "start": t1,
                "end": t2,
                "tag": "KOŞU",
                "text": beat2_text,
                "focus_player_id": sprinter["id"],
            },
            {
                "start": t2,
                "end": t_end,
                "tag": "FIRSAT",
                "text": beat3_text,
                "focus_player_id": sprinter["id"],
            },
        ],
        "key_players": key_players,
    }
