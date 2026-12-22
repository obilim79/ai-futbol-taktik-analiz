export interface AnalysisOptions {
  renderMode: 'pitch_3d' | 'real'
  tacticalTitle: string
  drawCircles: boolean
  drawIds: boolean
  drawArrows: boolean
  drawTrails: boolean
  drawHud: boolean
  preserveAudio: boolean
  confThreshold: number
  maxDurationSec: number
}

export interface UploadProgressInfo {
  percent: number
  loadedBytes: number
  totalBytes: number
}

export interface HealthResponse {
  status: string
  device: string
  ffmpeg: boolean
  model: string
  max_upload_mb?: number
}

export interface PlayerSummary {
  track_id: number
  frames_visible: number
  distance_px: number
  avg_speed_px_per_sec: number
  color_hex: string
}

export interface AnalysisResult {
  input_path: string
  output_path: string
  width: number
  height: number
  fps: number
  total_frames_processed: number
  duration_sec: number
  processing_time_sec: number
  unique_players_tracked: number
  max_simultaneous_players: number
  avg_players_per_frame: number
  audio_preserved: boolean
  device_used: string
  model_used: string
  top_players: PlayerSummary[]
}

export interface JobStatusResponse {
  job_id: string
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled'
  stage: string
  message: string
  progress_percent: number
  current_frame: number
  total_frames: number
  active_players: number
  unique_players: number
  filename: string
  created_at: string
  result: AnalysisResult | null
  error: string | null
  video_url: string | null
  download_url: string | null
  tracking_url?: string | null
}

export interface TrackingPlayerFrame {
  id: number
  team: number
  x: number
  z: number
  vx: number
  vz: number
}

export interface TrackingFrame {
  t: number
  players: TrackingPlayerFrame[]
  ball: { x: number; z: number; interp?: boolean } | null
}

export interface Point2D {
  x: number
  z: number
}

export interface TacticalEvent {
  id: string
  type: 'pass' | 'run' | 'shot' | 'zone'
  start: number
  end: number
  from_id?: number | null
  to_id?: number | null
  player_id?: number | null
  from?: Point2D
  to?: Point2D
  points?: Point2D[]
  x?: number
  z?: number
  rx?: number
  rz?: number
  label?: string
  auto?: boolean
  inferred?: boolean
}

export interface CommentaryBeat {
  start: number
  end: number
  tag: string
  text: string
  focus_player_id: number | null
  focus_ids?: number[]
}

export interface KeyPlayerInfo {
  id: number
  team: number
  frames: number
  max_speed: number
}

export interface TacticalCommentary {
  headline: string
  pitch_zone?: 'penalty_left' | 'penalty_right' | 'midfield'
  attacking_team?: number
  attacking_right?: boolean
  events?: TacticalEvent[]
  beats: CommentaryBeat[]
  key_players: KeyPlayerInfo[]
}

export interface TrackingPayload {
  version: number
  pitch: { length_m: number; width_m: number }
  pitch_zone?: 'penalty_left' | 'penalty_right' | 'midfield'
  goal_side?: 'left' | 'right' | null
  goal_time?: number | null
  fps: number
  duration_sec: number
  title: string
  teams: Record<string, { name: string; color: string; kit_id?: string }>
  player_meta?: Record<string, { name: string; number: number; team: number }>
  events?: TacticalEvent[]
  commentary?: TacticalCommentary
  frames: TrackingFrame[]
}

export interface StudioPlayer {
  id: number
  name: string
  number: number
  team: 0 | 1 | 2 // 0 = Takım A, 1 = Takım B, 2 = Kaleci
}

export interface StudioKeyframe {
  id: string
  tag: string
  subtitle: string
  durationSec: number
  isGoal: boolean
  positions: Record<number, Point2D>
  ball: Point2D
  ballHeight?: number
}

export interface StudioArrow {
  id: string
  keyframeIdx: number
  type: 'pass' | 'run' | 'shot' | 'zone'
  fromId?: number | null
  toId?: number | null // null => kale hedefi (pass/shot/run)
  fromPoint?: Point2D
  toPoint?: Point2D
  label: string
}

export interface StudioProject {
  title: string
  pitchZone: 'penalty_left' | 'penalty_right' | 'midfield'
  teamAName: string
  teamBName: string
  teamAKitId: string
  teamBKitId: string
  players: StudioPlayer[]
  keyframes: StudioKeyframe[]
  arrows: StudioArrow[]
}
