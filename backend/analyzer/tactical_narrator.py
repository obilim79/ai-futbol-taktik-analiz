"""Gercek 3D oyuncu/top koordinatlarindan olay tabanli taktik cizimler (pas, kosu, sut, bolge) ve Turkce anlatim uretir."""

from __future__ import annotations

import math
from typing import Any


def _zone_name_tr(x_m: float, z_m: float, pitch_zone: str = "midfield") -> str:
    if pitch_zone == "penalty_left" or x_m <= 24.0:
        if x_m <= 7.0 and 23.0 <= z_m <= 45.0:
            return "altıpas içinde"
        if x_m <= 16.8 and 14.0 <= z_m <= 54.0:
            return "ceza sahası içinde"
        if x_m <= 25.0 and 20.0 <= z_m <= 48.0:
            return "ceza sahası yayında"
        return "hücum bölgesinde"
    if pitch_zone == "penalty_right" or x_m >= 81.0:
        if x_m >= 98.0 and 23.0 <= z_m <= 45.0:
            return "altıpas içinde"
        if x_m >= 88.2 and 14.0 <= z_m <= 54.0:
            return "ceza sahası içinde"
        if x_m >= 80.0 and 20.0 <= z_m <= 48.0:
            return "ceza sahası yayında"
        return "hücum bölgesinde"
    if z_m < 21.0:
        return "sol kanatta"
    if z_m > 47.0:
        return "sağ kanatta"
    return "orta saha merkezinde"


def interpolate_ball_frames(
    frames: list[dict[str, Any]], max_gap_frames: int = 24
) -> None:
    """Eksik top karelerini dogrusal ara degerleme ile yumusatip doldurur."""
    known = [i for i, fr in enumerate(frames) if fr.get("ball") is not None]
    if len(known) < 2:
        return

    for a_idx, b_idx in zip(known, known[1:]):
        gap = b_idx - a_idx
        if 1 < gap <= max_gap_frames:
            ba = frames[a_idx]["ball"]
            bb = frames[b_idx]["ball"]
            dist = math.hypot(bb["x"] - ba["x"], bb["z"] - ba["z"])
            # Cok ucuk sicramalari (yanlis tespit) enterpole etme
            if dist > 48.0:
                continue
            for k in range(a_idx + 1, b_idx):
                ratio = (k - a_idx) / gap
                frames[k]["ball"] = {
                    "x": round(ba["x"] + (bb["x"] - ba["x"]) * ratio, 3),
                    "z": round(ba["z"] + (bb["z"] - ba["z"]) * ratio, 3),
                    "interp": True,
                }


def _extract_player_path(
    frames: list[dict[str, Any]],
    player_id: int,
    t_start: float,
    t_end: float,
    max_points: int = 8,
) -> list[dict[str, float]]:
    pts: list[tuple[float, float]] = []
    for fr in frames:
        t = float(fr.get("t", 0.0))
        if t < t_start - 0.1 or t > t_end + 0.1:
            continue
        for p in fr.get("players", []):
            if int(p["id"]) == player_id:
                pts.append((float(p["x"]), float(p["z"])))
                break
    if len(pts) < 2:
        return []
    # Basit hareketli ortalama yumusatma
    smooth: list[tuple[float, float]] = []
    for i in range(len(pts)):
        lo = max(0, i - 1)
        hi = min(len(pts), i + 2)
        chunk = pts[lo:hi]
        smooth.append(
            (
                sum(c[0] for c in chunk) / len(chunk),
                sum(c[1] for c in chunk) / len(chunk),
            )
        )
    if len(smooth) > max_points:
        step = (len(smooth) - 1) / (max_points - 1)
        sampled = [smooth[int(round(i * step))] for i in range(max_points)]
    else:
        sampled = smooth
    return [{"x": round(x, 2), "z": round(z, 2)} for x, z in sampled]


def _closest_player_at_time(
    fr: dict[str, Any], target_x: float, target_z: float, team_filter: int | None = None
) -> dict[str, Any] | None:
    best = None
    best_d = float("inf")
    for p in fr.get("players", []):
        team = int(p.get("team", 0))
        if team >= 2:
            continue
        if team_filter is not None and team != team_filter:
            continue
        d = math.hypot(float(p["x"]) - target_x, float(p["z"]) - target_z)
        if d < best_d:
            best_d = d
            best = p
    return best


def _detect_ball_passes(
    frames: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Top sahipligi degisimlerinden gercek pas/ara pas oklarini cikarir."""
    owner_seq: list[tuple[float, int, int, float, float]] = []  # (t, pid, team, x, z)
    for fr in frames:
        b = fr.get("ball")
        if not b:
            continue
        bx, bz = float(b["x"]), float(b["z"])
        p = _closest_player_at_time(fr, bx, bz)
        if p is None:
            continue
        d = math.hypot(float(p["x"]) - bx, float(p["z"]) - bz)
        if d <= 4.5:
            owner_seq.append(
                (float(fr.get("t", 0.0)), int(p["id"]), int(p["team"]), bx, bz)
            )

    if len(owner_seq) < 2:
        return []

    # Ardisik ayni sahip segmentlerini birlestir
    segs: list[dict[str, Any]] = []
    for t, pid, team, bx, bz in owner_seq:
        if not segs or segs[-1]["pid"] != pid:
            segs.append(
                {
                    "pid": pid,
                    "team": team,
                    "t_start": t,
                    "t_end": t,
                    "x_end": bx,
                    "z_end": bz,
                    "x_start": bx,
                    "z_start": bz,
                    "count": 1,
                }
            )
        else:
            segs[-1]["t_end"] = t
            segs[-1]["x_end"] = bx
            segs[-1]["z_end"] = bz
            segs[-1]["count"] += 1

    passes: list[dict[str, Any]] = []
    for s1, s2 in zip(segs, segs[1:]):
        dt = s2["t_start"] - s1["t_end"]
        dist = math.hypot(s2["x_start"] - s1["x_end"], s2["z_start"] - s1["z_end"])
        if 0.0 <= dt <= 2.4 and dist >= 3.2 and s1["team"] == s2["team"]:
            passes.append(
                {
                    "id": f"auto-pass-{len(passes)+1}",
                    "type": "pass",
                    "start": round(max(0.0, s1["t_end"] - 0.15), 2),
                    "end": round(max(s1["t_end"] + 0.65, s2["t_start"] + 0.5), 2),
                    "from_id": s1["pid"],
                    "to_id": s2["pid"],
                    "from": {"x": round(s1["x_end"], 2), "z": round(s1["z_end"], 2)},
                    "to": {"x": round(s2["x_start"], 2), "z": round(s2["z_start"], 2)},
                    "label": "Ara Pas",
                    "auto": True,
                }
            )
    return passes[:4]


def generate_tactical_commentary(
    frames: list[dict[str, Any]],
    duration_sec: float,
    custom_title: str = "",
    pitch_zone: str = "midfield",
) -> dict[str, Any]:
    """Takip edilen gercek oyuncu ve top hareketlerinden olay + cizim + Turkce anlatim cikarir."""
    if not frames or duration_sec <= 0:
        return {
            "headline": custom_title or "Pozisyon Analizi",
            "pitch_zone": pitch_zone,
            "beats": [
                {
                    "start": 0.0,
                    "end": max(1.0, duration_sec or 5.0),
                    "tag": "ANALİZ",
                    "text": "Oyuncu hareketleri ve saha yerleşimi takip ediliyor.",
                    "focus_player_id": None,
                }
            ],
            "events": [],
            "key_players": [],
        }

    # Oyuncu istatistikleri (hakem team=3 ve kaleci team=2 haric hucum/kosu analizinde)
    stats: dict[int, dict[str, Any]] = {}
    gk_ids: set[int] = set()
    team_dx = {0: 0.0, 1: 0.0}
    team_counts = {0: 0, 1: 0}

    for fr in frames:
        t = float(fr.get("t", 0.0))
        for p in fr.get("players", []):
            pid = int(p["id"])
            team = int(p.get("team", 0))
            if team == 3:
                continue  # Hakemleri anlatim disinda tut
            if team == 2:
                gk_ids.add(pid)
                continue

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
                    "first_t": t,
                    "last_t": t,
                    "first_x": x,
                    "first_z": z,
                    "last_x": x,
                    "last_z": z,
                    "peak_t": t,
                    "peak_x": x,
                    "peak_z": z,
                    "min_x": x,
                    "max_x": x,
                }
                stats[pid] = st

            st["frames"] += 1
            st["team"] = team
            st["sum_speed"] += spd
            st["last_t"] = t
            st["last_x"] = x
            st["last_z"] = z
            st["min_x"] = min(st["min_x"], x)
            st["max_x"] = max(st["max_x"], x)
            if spd > st["max_speed"]:
                st["max_speed"] = spd
                st["peak_t"] = t
                st["peak_x"] = x
                st["peak_z"] = z

            team_dx[team] = team_dx.get(team, 0.0) + vx
            team_counts[team] = team_counts.get(team, 0) + 1

    ranked = sorted(
        stats.values(),
        key=lambda s: (s["frames"] * 0.65 + s["max_speed"] * 3.8),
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
            "pitch_zone": pitch_zone,
            "beats": [
                {
                    "start": 0.0,
                    "end": round(duration_sec, 2),
                    "tag": "ANALİZ",
                    "text": "Sahadaki oyuncu dizilimi inceleniyor.",
                    "focus_player_id": None,
                }
            ],
            "events": [],
            "key_players": [],
        }

    # Hucum yonunu belirle: ceza sahasi bolgesiyse gercek kaleye dogru!
    if pitch_zone == "penalty_left":
        attacking_right = False
    elif pitch_zone == "penalty_right":
        attacking_right = True
    else:
        avg_dx_0 = team_dx[0] / max(1, team_counts[0])
        avg_dx_1 = team_dx[1] / max(1, team_counts[1])
        attacking_right = (avg_dx_0 + avg_dx_1) >= 0

    dir_word = "sağ kaleye" if attacking_right else "sol kaleye"

    # En hizli kaleye dogru kosan oyuncuyu (bitirici/kosucu) sec
    def _runner_score(s: dict[str, Any]) -> float:
        disp_toward_goal = (
            (s["last_x"] - s["first_x"])
            if attacking_right
            else (s["first_x"] - s["last_x"])
        )
        goal_prox = s["last_x"] / 105.0 if attacking_right else (105.0 - s["last_x"]) / 105.0
        return s["max_speed"] * 1.4 + max(0.0, disp_toward_goal) * 0.8 + goal_prox * 8.0

    pool = ranked[:10]
    sprinter = max(pool, key=_runner_score)
    att_team = sprinter["team"]

    support = next(
        (
            s
            for s in ranked
            if s["id"] != sprinter["id"] and s["team"] == att_team
        ),
        ranked[1] if len(ranked) > 1 else sprinter,
    )
    defender = next(
        (s for s in ranked if s["team"] != att_team),
        None,
    )

    # ===== OTOMATIK TAKTIK CIZIM OLAYLARI (PAS, KOSU, BOLGE, SUT) =====
    events: list[dict[str, Any]] = []

    t1 = round(duration_sec * 0.30, 2)
    t2 = round(duration_sec * 0.65, 2)
    t_end = round(duration_sec, 2)

    # 1. Gercek top paslari (eger top yakalandiysa)
    ball_passes = _detect_ball_passes(frames)
    if ball_passes:
        events.extend(ball_passes)
    elif support["id"] != sprinter["id"]:
        # Top cok kucuk oldugundan gorunmediyse, pasor -> kosucu baglantisini gercek konumlardan ciz
        events.append(
            {
                "id": "auto-pass-1",
                "type": "pass",
                "start": round(duration_sec * 0.14, 2),
                "end": round(duration_sec * 0.62, 2),
                "from_id": support["id"],
                "to_id": sprinter["id"],
                "from": {"x": round(support["first_x"], 2), "z": round(support["first_z"], 2)},
                "to": {"x": round(sprinter["peak_x"], 2), "z": round(sprinter["peak_z"], 2)},
                "label": "Ara Pas",
                "auto": True,
                "inferred": True,
            }
        )

    # 2. Kosucunun gercek egri kosu yolu (sari takip oku)
    run_pts = _extract_player_path(frames, sprinter["id"], 0.0, duration_sec)
    if len(run_pts) >= 2:
        disp = math.hypot(
            run_pts[-1]["x"] - run_pts[0]["x"], run_pts[-1]["z"] - run_pts[0]["z"]
        )
        if disp >= 1.5:
            events.append(
                {
                    "id": "auto-run-1",
                    "type": "run",
                    "start": 0.0,
                    "end": t_end,
                    "player_id": sprinter["id"],
                    "points": run_pts,
                    "label": "Savunma Arkası Koşu",
                    "auto": True,
                }
            )

    # 3. Tehlike / bosluk bolgesi (ceza sahasi ici)
    zone_x = sprinter["peak_x"]
    zone_z = sprinter["peak_z"]
    if pitch_zone == "penalty_left":
        zone_x = min(22.0, max(6.0, zone_x))
    elif pitch_zone == "penalty_right":
        zone_x = max(83.0, min(99.0, zone_x))
    events.append(
        {
            "id": "auto-zone-1",
            "type": "zone",
            "start": round(duration_sec * 0.25, 2),
            "end": t_end,
            "x": round(zone_x, 2),
            "z": round(zone_z, 2),
            "rx": 5.8,
            "rz": 4.2,
            "label": "Tehlike Bölgesi",
            "auto": True,
        }
    )

    # 4. Ceza sahasi icindeyse veya kaleye yakin bitiriyorsa SUT oku ekle
    near_goal = (
        pitch_zone in ("penalty_left", "penalty_right")
        or (not attacking_right and sprinter["last_x"] <= 22.0)
        or (attacking_right and sprinter["last_x"] >= 83.0)
    )
    if near_goal:
        goal_x = 104.4 if attacking_right else 0.6
        events.append(
            {
                "id": "auto-shot-1",
                "type": "shot",
                "start": round(duration_sec * 0.62, 2),
                "end": t_end,
                "from_id": sprinter["id"],
                "from": {"x": round(sprinter["last_x"], 2), "z": round(sprinter["last_z"], 2)},
                "to": {"x": goal_x, "z": 34.0},
                "label": "Şut / Bitiricilik",
                "auto": True,
            }
        )

    # ===== OLAY TABANLI TURKCE ANLATIM CUMLELERI =====
    start_zone = _zone_name_tr(support["first_x"], support["first_z"], pitch_zone)
    peak_zone = _zone_name_tr(sprinter["peak_x"], sprinter["peak_z"], pitch_zone)
    end_zone = _zone_name_tr(sprinter["last_x"], sprinter["last_z"], pitch_zone)

    att_label = "Takım A" if att_team == 0 else "Takım B"
    def_label = "Takım B" if att_team == 0 else "Takım A"
    has_gk = len(gk_ids) > 0

    beat1_text = (
        f"{att_label}, {start_zone} pozisyonu hazırlıyor; "
        f"{{p:{support['id']}}} topu saklarken {{p:{sprinter['id']}}} boşluğa hazırlanıyor."
        if support["id"] != sprinter["id"]
        else f"{att_label}, {start_zone} {dir_word} hücum yerleşimine geçiyor."
    )

    if support["id"] != sprinter["id"] and any(e["type"] == "pass" for e in events):
        beat2_text = (
            f"{{p:{support['id']}}}, {{p:{sprinter['id']}}} koşu yoluna ara pasını bırakıyor; "
            f"{peak_zone} savunma dengesiz yakalanıyor."
        )
    elif defender is not None:
        beat2_text = (
            f"{{p:{sprinter['id']}}}, {{p:{defender['id']}}} arkasına "
            f"{peak_zone} hızlanarak savunmayı geçiyor."
        )
    else:
        beat2_text = (
            f"{{p:{sprinter['id']}}} {peak_zone} temposunu artırıp savunma arkasına sarkıyor."
        )

    if near_goal:
        gk_phrase = "kaleciyle karşı karşıya kalıp" if has_gk else "kaleyi karşısına alıp"
        beat3_text = (
            f"{{p:{sprinter['id']}}} {end_zone} {gk_phrase} "
            f"vuruş açısını buluyor ve pozisyonu bitiriyor."
        )
    else:
        last_frame_players = frames[-1].get("players", [])
        att_cnt = sum(1 for p in last_frame_players if int(p.get("team", 0)) == att_team)
        def_cnt = sum(1 for p in last_frame_players if int(p.get("team", 0)) not in (att_team, 2, 3))
        if att_cnt > def_cnt and att_cnt >= 2:
            beat3_text = (
                f"{end_zone.capitalize()} {att_cnt}'e {def_cnt} sayısal üstünlük kuruluyor; "
                f"{{p:{sprinter['id']}}} tehlikeli pas kanalında."
            )
        else:
            beat3_text = (
                f"{def_label} {end_zone} hattını kapatmaya çalışırken "
                f"{{p:{sprinter['id']}}} kritik vuruş noktasında."
            )

    if custom_title.strip():
        auto_headline = custom_title.strip()
    elif pitch_zone in ("penalty_left", "penalty_right"):
        auto_headline = "Ceza sahası ara pası ve bitiricilik"
    else:
        auto_headline = f"{peak_zone.capitalize()} hızlı hücum"

    return {
        "headline": auto_headline,
        "pitch_zone": pitch_zone,
        "attacking_team": att_team,
        "attacking_right": attacking_right,
        "events": events,
        "beats": [
            {
                "start": 0.0,
                "end": t1,
                "tag": "KURULUM",
                "text": beat1_text,
                "focus_player_id": support["id"],
                "focus_ids": [support["id"], sprinter["id"]] if support["id"] != sprinter["id"] else [support["id"]],
            },
            {
                "start": t1,
                "end": t2,
                "tag": "ARA PAS" if support["id"] != sprinter["id"] else "KOŞU",
                "text": beat2_text,
                "focus_player_id": sprinter["id"],
                "focus_ids": [support["id"], sprinter["id"]] if support["id"] != sprinter["id"] else [sprinter["id"]],
            },
            {
                "start": t2,
                "end": t_end,
                "tag": "ŞUT" if near_goal else "FIRSAT",
                "text": beat3_text,
                "focus_player_id": sprinter["id"],
                "focus_ids": [sprinter["id"]],
            },
        ],
        "key_players": key_players,
    }
