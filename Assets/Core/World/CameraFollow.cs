using System;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Core.World
{
    /// <summary>
    /// Keeps the low-res camera on a character moving over the terrain: on the character, raised by the height it stands
    /// on, a little ahead in the direction it moves, and dipping briefly when it lands.
    /// </summary>
    [RequireComponent(typeof(LowResCamera))]
    public sealed class CameraFollow : MonoBehaviour
    {
        [Header("Lead")]
        [Tooltip("Seconds of the character's movement the camera looks ahead in the direction it moves (0 = no lead).")]
        [Min(0)] [SerializeField] private float leadTime = 0.06f;

        [Tooltip("Most tiles the camera looks ahead.")]
        [Min(0)] [SerializeField] private float leadMax = 0.6f;

        [Tooltip("Seconds the camera takes to ease to a new lead, e.g. after turning around.")]
        [Min(0.01f)] [SerializeField] private float leadSmoothing = 0.8f;

        [Header("Height")]
        [Tooltip("Seconds the camera takes to ease to a new height, such as after a drop or onto a ledge.")]
        [Min(0.01f)] [SerializeField] private float heightSmoothing = 0.6f;

        [Header("Landing dip")]
        [Tooltip("Pixels the camera dips on landing from a jump or drop (0 = none).")]
        [Min(0)] [SerializeField] private float heavyDipPixels;

        [Tooltip("Pixels the camera dips on landing from a hop in place (0 = none).")]
        [Min(0)] [SerializeField] private float lightDipPixels;

        /// <summary>Seconds the camera takes to recover from a landing dip.</summary>
        private const float DipDuration = 0.2f;


        private LowResCamera _camera;
        private UnityEngine.Camera _mainCamera;
        private int _mainCameraMask;
        private TerrainMovement _target;
        private Vector2 _lead, _leadVelocity;
        private float? _height;
        private float _takeOff, _heightVelocity;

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
            _height = null;
            _heightVelocity = 0;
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
            if (move == AirMove.LadderTop) return;
            _dipStart = Time.time;
            _dipDepth = (move == AirMove.Hop ? lightDipPixels : heavyDipPixels) / LowResCamera.PixelsPerUnit;
        }

        // Follow the character, raised by the height of its body, so it stays on screen on ramps too. In the air the
        // camera never rises above the height the body left from, so a jump does not bob it. The camera eases slowly to
        // each new height, so a drop or a ledge barely shows. A character without a physical body is raised by the
        // terrain under its feet. The focus is not snapped: the camera renders on whole texels and moves the image by the remainder
        // in screen pixels, so the world scrolls smoothly at any speed instead of in uneven texel steps; the character,
        // drawn on whole texels, wobbles by less than a texel instead.
        // The camera also leads a little in the direction the character moves, easing there and back so turning around
        // swings it over smoothly, so more of the way ahead is in view.
        private void LateUpdate()
        {
            if (!_target) return;
            var lead = Vector2.ClampMagnitude(_target.PlanarVelocity * leadTime, leadMax);
            _lead = Vector2.SmoothDamp(_lead, lead, ref _leadVelocity, leadSmoothing);
            var dip = Mathf.Clamp01((Time.time - _dipStart) / DipDuration);
            var dipOffset = -_dipDepth * (1 - dip) * (1 - dip);
            var upright = _target.Upright;
            float target;
            if (upright.PhysicalHeight is not { } body) target = upright.BaseHeight();
            else if (upright.InAir) target = Mathf.Min(body, _takeOff);
            else target = _takeOff = body;
            _height = _height is { } height ? Mathf.SmoothDamp(height, target, ref _heightVelocity, heightSmoothing) : target;
            _camera.Focus = (Vector2)_target.transform.position + Vector2.up * (_height.Value + dipOffset) + _lead;
        }
    }
}
