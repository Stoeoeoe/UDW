using System;
using UnityEngine;
using UnityEngine.Rendering.Universal;
using UnityEngine.UI;

namespace Core.World
{
    /// <summary>
    /// Renders the 3D world as pixel art. The ground lies on XY and height rises towards the camera (-Z). A sheared
    /// orthographic projection maps a point at (x, y) with height h to the screen at (x, y + h), so ground tiles and
    /// upright faces both show one texel per pixel at <see cref="PixelsPerUnit"/>. Depth runs along (0, 1, 1): points
    /// further north or lower are further away.
    /// The camera renders into a low-resolution target snapped to whole texels, which is shown at an integer scale.
    /// The sub-texel remainder of the focus shifts the shown image by whole screen pixels, so scrolling stays smooth.
    /// </summary>
    [RequireComponent(typeof(UnityEngine.Camera))]
    [DefaultExecutionOrder(1000)]
    public sealed class LowResCamera : MonoBehaviour
    {
        public const int PixelsPerUnit = 16;

        [Tooltip("Smallest world area shown, in pixels. The integer scale is the largest that still shows it.")]
        [SerializeField] private Vector2Int referenceResolution = new(480, 270);

        [Tooltip("Half the depth range rendered around the focus, in world units.")]
        [SerializeField, Min(1)] private float depthRange = 256;

        /// <summary>World XY position shown at the screen center.</summary>
        public Vector2 Focus { get; set; }

        /// <summary>Screen pixels per rendered pixel.</summary>
        public int PixelRatio { get; private set; } = 1;

        private UnityEngine.Camera _camera;
        private RenderTexture _target;
        private RawImage _output;
        private Vector2 _snappedFocus;

        private void Awake()
        {
            if (referenceResolution.x <= 0 || referenceResolution.y <= 0)
                throw new InvalidOperationException("The low-res camera needs a positive reference resolution.");
            _camera = GetComponent<UnityEngine.Camera>();
            _camera.orthographic = true;
            _camera.allowMSAA = false;
            _camera.allowHDR = true;
            var cameraData = _camera.GetUniversalAdditionalCameraData();
            cameraData.renderPostProcessing = true;
            _camera.cullingMask &= ~ModelSprite.Mask;
            CreateOutput();
        }

        private void OnDestroy()
        {
            if (_target) _target.Release();
            Destroy(_target);
        }

        private void LateUpdate()
        {
            PixelRatio = Mathf.Max(1, Mathf.Min(Screen.width / referenceResolution.x, Screen.height / referenceResolution.y));
            // Even sizes put texel edges on whole world texels; the extra texels cover the sub-texel shift.
            var width = Even(Mathf.CeilToInt((float)Screen.width / PixelRatio) + 2);
            var height = Even(Mathf.CeilToInt((float)Screen.height / PixelRatio) + 2);
            EnsureTarget(width, height);

            var snapped = new Vector2(Snap(Focus.x), Snap(Focus.y));
            _snappedFocus = snapped;
            Aim(_camera, snapped, width, height, depthRange);

            // Place the image by its corner on whole screen pixels, moved against the sub-texel remainder.
            var shift = (Focus - snapped) * (PixelsPerUnit * PixelRatio);
            var rect = _output.rectTransform;
            rect.sizeDelta = new Vector2(width * PixelRatio, height * PixelRatio);
            rect.anchoredPosition = new Vector2(
                Mathf.Round((Screen.width - width * PixelRatio) * 0.5f - shift.x),
                Mathf.Round((Screen.height - height * PixelRatio) * 0.5f - shift.y));
        }

        /// <summary>
        /// Points a camera at a focus (snapped to whole texels) with the world's sheared projection, for a target of the
        /// given size in texels. The editor's island preview aims its own camera with it.
        /// </summary>
        public static void Aim(UnityEngine.Camera camera, Vector2 snappedFocus, int width, int height, float depthRange)
        {
            var halfWidth = width * 0.5f / PixelsPerUnit;
            var halfHeight = height * 0.5f / PixelsPerUnit;
            // View space: x right, y up on screen (y + h with h = -z), -z away from the camera along (0, 1, 1).
            var view = new Matrix4x4(
                new Vector4(1, 0, 0, 0),
                new Vector4(0, 1, -1, 0),
                new Vector4(0, -1, -1, 0),
                new Vector4(-snappedFocus.x, -snappedFocus.y, snappedFocus.y - depthRange, 1));
            // The point at view origin, so position-based shading sees where the camera actually is.
            camera.transform.position = new Vector3(snappedFocus.x, snappedFocus.y - depthRange * 0.5f, -depthRange * 0.5f);
            camera.worldToCameraMatrix = view;
            camera.projectionMatrix = Matrix4x4.Ortho(-halfWidth, halfWidth, -halfHeight, halfHeight, 0, depthRange * 2);
        }

        public static float Snap(float value) => Mathf.Round(value * PixelsPerUnit) / PixelsPerUnit;

        private static int Even(int value) => value + (value & 1);

        private void EnsureTarget(int width, int height)
        {
            if (_target && _target.width == width && _target.height == height) return;
            if (_target)
            {
                _camera.targetTexture = null;
                _target.Release();
                Destroy(_target);
            }

            _target = new RenderTexture(width, height, 24, RenderTextureFormat.DefaultHDR)
            {
                name = "Low-res image",
                filterMode = FilterMode.Point,
                useMipMap = false,
                antiAliasing = 1,
            };
            _target.Create();
            _camera.targetTexture = _target;
            _output.texture = _target;
        }

        /// <summary>
        /// The point of the view plane shown at a screen position: x as on the ground, y as the ground's y plus its height
        /// (see the class summary), in world units.
        /// </summary>
        public Vector2 ScreenToView(Vector2 screenPosition)
        {
            var rect = _output.rectTransform;
            var texels = (screenPosition - rect.anchoredPosition) / PixelRatio - rect.sizeDelta / (2f * PixelRatio);
            return _snappedFocus + texels / PixelsPerUnit;
        }

        /// <summary>The screen position showing a point of the view plane (<see cref="ScreenToView"/>).</summary>
        public Vector2 ViewToScreen(Vector2 view)
        {
            var rect = _output.rectTransform;
            return rect.anchoredPosition + rect.sizeDelta / 2f + (view - _snappedFocus) * (PixelsPerUnit * PixelRatio);
        }

        /// <summary>The overlay canvas showing the low-resolution image.</summary>
        public GameObject Output => _output.canvas.gameObject;

        /// <summary>A camera that only clears the screen, and an overlay canvas showing the low-resolution image.</summary>
        private void CreateOutput()
        {
            var display = new GameObject("Low-res display", typeof(UnityEngine.Camera));
            display.transform.SetParent(transform, false);
            var displayCamera = display.GetComponent<UnityEngine.Camera>();
            displayCamera.cullingMask = 0;
            displayCamera.clearFlags = CameraClearFlags.SolidColor;
            displayCamera.backgroundColor = Color.black;
            displayCamera.depth = _camera.depth + 1;

            var canvasObject = new GameObject("Low-res output", typeof(Canvas));
            canvasObject.transform.SetParent(transform, false);
            var canvas = canvasObject.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvas.sortingOrder = short.MinValue;
            canvas.pixelPerfect = true;

            var image = new GameObject("Image", typeof(RectTransform), typeof(RawImage));
            image.transform.SetParent(canvasObject.transform, false);
            _output = image.GetComponent<RawImage>();
            _output.raycastTarget = false;
            var rect = _output.rectTransform;
            rect.anchorMin = rect.anchorMax = rect.pivot = Vector2.zero;
        }
    }
}
