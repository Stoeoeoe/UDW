using System;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Core.World
{
    /// <summary>
    /// Keeps the low-res camera on a character moving over the terrain: framed inside a centered dead zone with soft-zone
    /// bounds and axis damping, raised by the height it stands on, a little ahead in the direction it moves, and dipping
    /// briefly when it lands.
    /// </summary>
    [RequireComponent(typeof(LowResCamera))]
    public sealed class CameraFollow : MonoBehaviour
    {
        [Header("Framing")]
        [Tooltip("Width and height of the centered dead zone, in tiles. Moving inside it leaves the camera still.")]
        [Min(0)] [SerializeField] private Vector2 deadZoneSize = new(2.5f, 2f);

        [Tooltip("Width and height of the outer soft zone, in tiles. The camera never lets the target drift outside it.")]
        [Min(0)] [SerializeField] private Vector2 softZoneSize = new(6f, 6f);

        [Tooltip("Seconds to settle toward the dead zone edge on each axis (0 = instant).")]
        [Min(0)] [SerializeField] private Vector2 damping = new(0.45f, 0.55f);

        [Header("Lead")]
        [Tooltip("Seconds of the character's movement the camera looks ahead in the direction it moves (0 = no lead).")]
        [Min(0)] [SerializeField] private float leadTime = 0.06f;

        [Tooltip("Most tiles the camera looks ahead.")]
        [Min(0)] [SerializeField] private float leadMax = 0.6f;

        [Tooltip("Seconds the camera takes to ease to a new lead, e.g. after turning around.")]
        [Min(0.01f)] [SerializeField] private float leadSmoothing = 0.8f;

        [Header("Landing dip")]
        [Tooltip("Pixels the camera dips on landing from a jump or drop (0 = none).")]
        [Min(0)] [SerializeField] private float heavyDipPixels;

        [Tooltip("Pixels the camera dips on landing from a hop in place (0 = none).")]
        [Min(0)] [SerializeField] private float lightDipPixels;

        /// <summary>Seconds the camera takes to recover from a landing dip.</summary>
        private const float DipDuration = 0.2f;

        // Matches Cinemachine's exponential damping residual (~99% settled at dampTime).
        private const float DampingLogResidual = 4.605170186f;

        private LowResCamera _camera;
        private UnityEngine.Camera _mainCamera;
        private int _mainCameraMask;
        private TerrainMovement _target;
        private Vector2 _focus, _lead, _leadVelocity;
        private bool _hasFocus;
        private float _takeOff;

        /// <summary>When the camera last dipped, and how far, in tiles.</summary>
        private float _dipStart = float.NegativeInfinity, _dipDepth;

        private void Awake() => _camera = GetComponent<LowResCamera>();

        private void Start()
        {
            SceneManager.activeSceneChanged += OnActiveSceneChanged;
            if (SceneManager.GetActiveScene() == gameObject.scene) MaskMainCamera();
        }

        private void OnActiveSceneChanged(Scene previous, Scene current)
        {
            if (previous == gameObject.scene) RestoreMainCamera();
            if (current == gameObject.scene) MaskMainCamera();
        }

        private void MaskMainCamera()
        {
            // The low-res image covers the screen. The pointer, prompts and dialogue still use Camera.main.
            _mainCamera = UnityEngine.Camera.main;
            if (!_mainCamera) throw new InvalidOperationException("Terrain camera follow needs a camera tagged MainCamera.");
            _mainCameraMask = _mainCamera.cullingMask;
            _mainCamera.cullingMask = 0;
        }

        private void RestoreMainCamera()
        {
            if (_mainCamera) _mainCamera.cullingMask = _mainCameraMask;
            _mainCamera = null;
        }

        /// <summary>Follows the character from now on, in place of the one followed before.</summary>
        public void Follow(TerrainMovement target)
        {
            if (_target) _target.Landed -= OnLanded;
            _target = target;
            _hasFocus = false;
            _lead = Vector2.zero;
            _leadVelocity = Vector2.zero;
            _takeOff = 0;
            target.Landed += OnLanded;
        }

        private void OnDestroy()
        {
            SceneManager.activeSceneChanged -= OnActiveSceneChanged;
            if (_target) _target.Landed -= OnLanded;
            RestoreMainCamera();
        }

        /// <summary>Touching down dips the camera: deeper after a jump or drop than after a hop in place.</summary>
        private void OnLanded(AirMove move)
        {
            if (move is AirMove.LadderTop or AirMove.PullUp) return;
            _dipStart = Time.time;
            _dipDepth = (move == AirMove.Hop ? lightDipPixels : heavyDipPixels) / LowResCamera.PixelsPerUnit;
        }

        // Follow the character, raised by the height of its body, so it stays on screen on ramps too. In the air the
        // camera never rises above the height the body left from, so a jump does not bob it. A character without a
        // physical body is raised by the terrain under its feet. The tracked view position (including lead) stays inside
        // a centered dead zone until it crosses an edge, then eases toward the dead-zone boundary and is clamped within
        // the soft zone. The focus is not snapped: the camera renders on whole texels and moves the image by the
        // remainder in screen pixels, so the world scrolls smoothly at any speed instead of in uneven texel steps.
        private void LateUpdate() => Step(Time.deltaTime);

        internal void Step(float deltaTime)
        {
            if (!_target) return;
            var upright = _target.Upright;
            float targetHeight;
            if (upright.PhysicalHeight is not { } body) targetHeight = upright.BaseHeight();
            else if (upright.InAir && _target.CurrentAirMove != AirMove.PullUp) targetHeight = Mathf.Min(body, _takeOff);
            else targetHeight = _takeOff = body;

            var target = (Vector2)_target.transform.position + Vector2.up * targetHeight;
            if (!_hasFocus)
            {
                _focus = target;
                _hasFocus = true;
            }
            else
            {
                var desiredLead = Vector2.ClampMagnitude(_target.PlanarVelocity * leadTime, leadMax);
                _lead = deltaTime > 0f
                    ? Vector2.SmoothDamp(_lead, desiredLead, ref _leadVelocity, leadSmoothing, float.PositiveInfinity, deltaTime)
                    : _lead;
                _focus = StepFraming(_focus, target + _lead, deadZoneSize, softZoneSize, damping, deltaTime);
            }

            var dip = Mathf.Clamp01((Time.time - _dipStart) / DipDuration);
            var dipOffset = -_dipDepth * (1 - dip) * (1 - dip);
            _camera.Focus = _focus + Vector2.up * dipOffset;
        }

        /// <summary>
        /// Advances <paramref name="focus"/> toward <paramref name="target"/> using a centered dead zone, exponential
        /// damping, and outer soft-zone clamping.
        /// </summary>
        internal static Vector2 StepFraming(Vector2 focus, Vector2 target, Vector2 deadZoneSize, Vector2 softZoneSize,
            Vector2 damping, float deltaTime) => new(
            StepAxis(focus.x, target.x, deadZoneSize.x, softZoneSize.x, damping.x, deltaTime),
            StepAxis(focus.y, target.y, deadZoneSize.y, softZoneSize.y, damping.y, deltaTime));

        private static float StepAxis(float focus, float target, float deadSize, float softSize, float dampTime, float deltaTime)
        {
            float deadHalf = Mathf.Max(0f, deadSize) * 0.5f;
            float softHalf = Mathf.Max(deadHalf, Mathf.Max(0f, softSize) * 0.5f);
            float delta = target - focus;

            float excess = 0f;
            if (delta > deadHalf) excess = delta - deadHalf;
            else if (delta < -deadHalf) excess = delta + deadHalf;

            if (excess != 0f)
                focus += Damp(excess, dampTime, deltaTime);

            float postDelta = target - focus;
            if (postDelta > softHalf) focus = target - softHalf;
            else if (postDelta < -softHalf) focus = target + softHalf;

            return focus;
        }

        private static float Damp(float excess, float dampTime, float deltaTime)
        {
            if (deltaTime <= 0f) return 0f;
            if (dampTime <= 0f) return excess;
            return excess * (1f - Mathf.Exp(-DampingLogResidual * deltaTime / dampTime));
        }
    }
}
