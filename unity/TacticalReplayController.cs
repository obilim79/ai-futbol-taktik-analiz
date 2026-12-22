using System;
using System.Collections.Generic;
using UnityEngine;

namespace AiFutbolTaktik
{
    /// <summary>
    /// AI Futbol Taktik Analiz uygulamasindan indirilen tracking.json dosyasini
    /// Unity 3D sahnesinde gercek 3D oyuncular, sari oklar ve yayin kamerasiyla canlandirir.
    /// </summary>
    public class TacticalReplayController : MonoBehaviour
    {
        [Header("Takip Verisi (tracking.json)")]
        public TextAsset trackingJsonFile;

        [Header("3D Prefablar (Bos birakilirsa otomatik olusturulur)")]
        public GameObject playerPrefab;
        public GameObject ballPrefab;

        [Header("Oynatma Ayarlari")]
        [Range(0.25f, 2f)]
        public float playbackSpeed = 1f;
        public bool loop = true;
        public bool followActionCamera = true;

        private TrackingPayload _data;
        private float _elapsed;
        private readonly Dictionary<int, Transform> _playerObjects = new();
        private readonly Dictionary<int, LineRenderer> _arrowLines = new();
        private Transform _ballObject;
        private Material _teamAMat;
        private Material _teamBMat;
        private Material _arrowMat;

        [Serializable]
        private class TrackingPayload
        {
            public PitchInfo pitch;
            public float fps;
            public float duration_sec;
            public string title;
            public FrameEntry[] frames;
        }

        [Serializable]
        private class PitchInfo
        {
            public float length_m = 105f;
            public float width_m = 68f;
        }

        [Serializable]
        private class FrameEntry
        {
            public float t;
            public PlayerEntry[] players;
            public BallEntry ball;
        }

        [Serializable]
        private class PlayerEntry
        {
            public int id;
            public int team;
            public float x;
            public float z;
            public float vx;
            public float vz;
        }

        [Serializable]
        private class BallEntry
        {
            public float x;
            public float z;
        }

        private void Start()
        {
            BuildMaterials();
            Build3DStadiumPitch();

            if (trackingJsonFile != null)
            {
                _data = JsonUtility.FromJson<TrackingPayload>(trackingJsonFile.text);
                Debug.Log($"[TaktikAnaliz] {_data.frames.Length} kare yuklendi ({_data.duration_sec} sn).");
            }
            else
            {
                Debug.LogWarning("[TaktikAnaliz] Inspector'dan tracking.json dosyasini atayin.");
            }
        }

        private void Update()
        {
            if (_data == null || _data.frames == null || _data.frames.Length < 2)
                return;

            float duration = Mathf.Max(0.1f, _data.duration_sec);
            _elapsed += Time.deltaTime * playbackSpeed;
            if (_elapsed > duration)
            {
                _elapsed = loop ? (_elapsed % duration) : duration;
            }

            float frameFloat = _elapsed * Mathf.Max(1f, _data.fps);
            int idxA = Mathf.Clamp(Mathf.FloorToInt(frameFloat), 0, _data.frames.Length - 1);
            int idxB = Mathf.Clamp(idxA + 1, 0, _data.frames.Length - 1);
            float alpha = Mathf.Clamp01(frameFloat - idxA);

            RenderInterpolatedFrame(_data.frames[idxA], _data.frames[idxB], alpha);
        }

        private void BuildMaterials()
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Standard");
            _teamAMat = new Material(shader) { color = new Color(0.96f, 0.97f, 0.99f) };
            _teamBMat = new Material(shader) { color = new Color(0.18f, 0.45f, 0.92f) };
            _arrowMat = new Material(Shader.Find("Sprites/Default")) { color = new Color(0.98f, 0.80f, 0.08f) };
        }

        private void Build3DStadiumPitch()
        {
            GameObject pitch = GameObject.CreatePrimitive(PrimitiveType.Plane);
            pitch.name = "FootballPitch_105x68";
            pitch.transform.position = new Vector3(52.5f, 0f, 34f);
            pitch.transform.localScale = new Vector3(10.5f, 1f, 6.8f);
            Shader shader = Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Standard");
            pitch.GetComponent<Renderer>().material = new Material(shader) { color = new Color(0.16f, 0.48f, 0.21f) };
        }

        private void RenderInterpolatedFrame(FrameEntry a, FrameEntry b, float alpha)
        {
            var nextLookup = new Dictionary<int, PlayerEntry>();
            if (b.players != null)
            {
                foreach (var p in b.players) nextLookup[p.id] = p;
            }

            var seenIds = new HashSet<int>();
            Vector3 centerSum = Vector3.zero;
            int centerCount = 0;

            if (a.players != null)
            {
                foreach (var p in a.players)
                {
                    seenIds.Add(p.id);
                    Vector3 posA = new Vector3(p.x, 0f, p.z);
                    Vector3 pos = posA;
                    if (nextLookup.TryGetValue(p.id, out var pNext))
                    {
                        pos = Vector3.Lerp(posA, new Vector3(pNext.x, 0f, pNext.z), alpha);
                    }

                    Transform tr = GetOrCreatePlayer(p.id, p.team);
                    tr.gameObject.SetActive(true);
                    tr.position = pos;

                    Vector3 vel = new Vector3(p.vx, 0f, p.vz);
                    if (vel.sqrMagnitude > 0.25f)
                    {
                        tr.rotation = Quaternion.Slerp(
                            tr.rotation,
                            Quaternion.LookRotation(vel.normalized, Vector3.up),
                            Time.deltaTime * 10f
                        );
                        UpdateArrow(p.id, pos, vel);
                    }
                    else if (_arrowLines.TryGetValue(p.id, out var line))
                    {
                        line.enabled = false;
                    }

                    centerSum += pos;
                    centerCount++;
                }
            }

            foreach (var kv in _playerObjects)
            {
                if (!seenIds.Contains(kv.Key))
                {
                    kv.Value.gameObject.SetActive(false);
                    if (_arrowLines.TryGetValue(kv.Key, out var line)) line.enabled = false;
                }
            }

            if (a.ball != null && a.ball.x > 0.01f)
            {
                if (_ballObject == null)
                {
                    GameObject bObj = ballPrefab != null
                        ? Instantiate(ballPrefab)
                        : GameObject.CreatePrimitive(PrimitiveType.Sphere);
                    bObj.name = "Football";
                    bObj.transform.localScale = Vector3.one * 0.45f;
                    _ballObject = bObj.transform;
                }
                _ballObject.gameObject.SetActive(true);
                _ballObject.position = new Vector3(a.ball.x, 0.24f, a.ball.z);
            }

            if (followActionCamera && centerCount > 0 && Camera.main != null)
            {
                Vector3 focus = centerSum / centerCount;
                Vector3 desiredCam = focus + new Vector3(0f, 18f, -24f);
                Camera.main.transform.position = Vector3.Lerp(
                    Camera.main.transform.position, desiredCam, Time.deltaTime * 3f
                );
                Camera.main.transform.LookAt(focus + Vector3.up * 1.2f);
            }
        }

        private Transform GetOrCreatePlayer(int trackId, int team)
        {
            if (_playerObjects.TryGetValue(trackId, out var existing))
                return existing;

            GameObject obj = playerPrefab != null
                ? Instantiate(playerPrefab)
                : GameObject.CreatePrimitive(PrimitiveType.Capsule);
            obj.name = $"Player_{trackId}";
            obj.transform.localScale = new Vector3(0.75f, 0.95f, 0.75f);
            var rend = obj.GetComponentInChildren<Renderer>();
            if (rend != null) rend.material = team == 0 ? _teamAMat : _teamBMat;

            // Zemin sari yon oku
            var arrowObj = new GameObject($"Arrow_{trackId}");
            var lr = arrowObj.AddComponent<LineRenderer>();
            lr.positionCount = 2;
            lr.startWidth = 0.22f;
            lr.endWidth = 0.05f;
            lr.material = _arrowMat;
            lr.enabled = false;
            _arrowLines[trackId] = lr;

            _playerObjects[trackId] = obj.transform;
            return obj.transform;
        }

        private void UpdateArrow(int trackId, Vector3 footPos, Vector3 velocity)
        {
            if (!_arrowLines.TryGetValue(trackId, out var lr)) return;
            lr.enabled = true;
            float len = Mathf.Clamp(velocity.magnitude * 0.9f, 1.5f, 6.5f);
            Vector3 start = footPos + Vector3.up * 0.12f;
            Vector3 end = start + velocity.normalized * len;
            lr.SetPosition(0, start);
            lr.SetPosition(1, end);
        }
    }
}
