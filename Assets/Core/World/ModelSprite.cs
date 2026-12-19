using System;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Core.World
{
    /// <summary>
    /// Shows a live 3D model as pixel art that does not shimmer as the model turns. A camera with the world's sheared
    /// projection renders the model, alone, several times larger than the world's pixels; a quad standing in the world
    /// shrinks that image to world pixels by averaging, and outlines it (World/Model Sprite). Averaging many samples per
    /// pixel is what steadies the picture. The model sorts against the world as one upright sprite, standing at the south
    /// edge of its footprint. Put it on the object that holds the model (a <see cref="GroundMesh"/>), whose renderers
    /// are the model; they move to the capture layer, which the world's camera does not draw.
    /// </summary>
    [DefaultExecutionOrder(1100)]
    public sealed class ModelSprite : MonoBehaviour
    {
        /// <summary>Layer the model is drawn on for capture. The world's camera leaves it out.</summary>
        public const string LayerName = "ModelCapture";

        /// <summary>Texels of room around the model, for its outline.</summary>
        private const int Margin = 3;

        [Tooltip("World/Model Sprite material. Each model copies it.")]
        [SerializeField] private Material composite;

        [Tooltip("Samples per world pixel along each side.")]
        [SerializeField, Range(2, 8)] private int supersample = 4;

        private const int Pixels = LowResCamera.PixelsPerUnit;
        private static readonly int CaptureId = Shader.PropertyToID("_Capture");
        private static readonly int SizeId = Shader.PropertyToID("_Size");

        private UnityEngine.Camera _camera;
        private RenderTexture _target;
        private Transform _quad;
        private Material _material;
        private Mesh _mesh;
        private Vector3 _built = new(float.NaN, 0, 0);

        /// <summary>Mask of the capture layer, to leave out of the world's camera.</summary>
        public static int Mask => 1 << CaptureLayer;

        private static int CaptureLayer
        {
            get
            {
                var layer = LayerMask.NameToLayer(LayerName);
                if (layer < 0) throw new InvalidOperationException($"Layer '{LayerName}' is missing from the project's layers.");
                return layer;
            }
        }

        private void Awake()
        {
            if (!composite) throw new InvalidOperationException("A model sprite needs its composite material.");
            foreach (var child in GetComponentsInChildren<Transform>(true)) child.gameObject.layer = CaptureLayer;
        }

        private void OnDestroy()
        {
            if (_target) _target.Release();
            Destroy(_target);
            Destroy(_material);
            Destroy(_mesh);
        }

        // After the ground has put the model in place, and again if it moves.
        private void LateUpdate()
        {
            if (transform.position != _built) Build();
        }

        private void Build()
        {
            _built = transform.position;
            var pivot = transform.position;
            var radius = 0f;
            float low = float.MaxValue, high = float.MinValue;
            foreach (var renderer in GetComponentsInChildren<Renderer>())
            {
                if (renderer.transform == _quad) continue;
                var bounds = renderer.bounds;
                for (var i = 0; i < 8; i++)
                {
                    var corner = bounds.center + Vector3.Scale(bounds.extents, new Vector3(i & 1, (i >> 1) & 1, (i >> 2) & 1) * 2 - Vector3.one);
                    radius = Mathf.Max(radius, ((Vector2)corner - (Vector2)pivot).magnitude);
                    low = Mathf.Min(low, -corner.z);
                    high = Mathf.Max(high, -corner.z);
                }
            }

            // The quad stands at the south edge, from the model's lowest height to a screen row above its highest point.
            radius += Margin / (float)Pixels;
            var left = Floor(pivot.x - radius);
            var right = Ceil(pivot.x + radius);
            var planeY = Floor(pivot.y - radius);
            var bottom = Mathf.Max(0, Floor(low - Margin / (float)Pixels));
            var top = Ceil(pivot.y + radius + high + Margin / (float)Pixels - planeY);
            var width = Mathf.RoundToInt((right - left) * Pixels);
            var height = Mathf.RoundToInt((top - bottom) * Pixels);

            EnsureCapture(width, height);
            var focus = new Vector2((left + right) * 0.5f, planeY + (bottom + top) * 0.5f);
            LowResCamera.Aim(_camera, focus, width, height, 256);

            if (GroundSurface.Current != null)
                _quad.SetPositionAndRotation(new Vector3(focus.x, planeY, -(bottom + top) * 0.5f), Quaternion.Euler(-90, 0, 0));
            else
                // Indoor maps use an unsheared XY camera. The captured image already includes the model's height.
                _quad.SetPositionAndRotation(new Vector3(focus.x, focus.y, pivot.z), Quaternion.identity);
            _quad.localScale = new Vector3(right - left, top - bottom, 1);
            _material.SetVector(SizeId, new Vector4(width, height, supersample, 0));
        }

        private void UseModelRenderer()
        {
            var pipeline = (UniversalRenderPipelineAsset)GraphicsSettings.currentRenderPipeline;
            for (var i = 0; i < pipeline.rendererDataList.Length; i++)
            {
                if (!(pipeline.rendererDataList[i] is UniversalRendererData)) continue;
                _camera.GetUniversalAdditionalCameraData().SetRenderer(i);
                return;
            }

            throw new InvalidOperationException("Model sprite capture requires the project's 3D renderer.");
        }

        private void EnsureCapture(int width, int height)
        {
            if (!_camera)
            {
                var holder = new GameObject("Model capture");
                holder.transform.SetParent(transform, false);
                _camera = holder.AddComponent<UnityEngine.Camera>();
                _camera.orthographic = true;
                _camera.clearFlags = CameraClearFlags.SolidColor;
                _camera.backgroundColor = Color.clear;
                _camera.cullingMask = Mask;
                _camera.allowMSAA = false;
                _camera.depth = -100;
                UseModelRenderer();

                _mesh = new Mesh { name = "Model sprite quad" };
                _mesh.SetVertices(new[] { new Vector3(-0.5f, -0.5f), new Vector3(0.5f, -0.5f), new Vector3(-0.5f, 0.5f), new Vector3(0.5f, 0.5f) });
                _mesh.SetUVs(0, new[] { Vector2.zero, Vector2.right, Vector2.up, Vector2.one });
                _mesh.SetTriangles(new[] { 0, 2, 1, 2, 3, 1 }, 0);
                _mesh.bounds = new Bounds(Vector3.zero, new Vector3(1, 1, 0.1f));

                var quad = new GameObject("Model sprite");
                quad.transform.SetParent(transform, false);
                _quad = quad.transform;
                quad.AddComponent<MeshFilter>().sharedMesh = _mesh;
                var renderer = quad.AddComponent<MeshRenderer>();
                if (GroundSurface.Current == null) renderer.sortingLayerName = "Objects";
                renderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
                renderer.receiveShadows = false;
                _material = new Material(composite);
                renderer.sharedMaterial = _material;
            }

            var size = new Vector2Int(width * supersample, height * supersample);
            if (_target && _target.width == size.x && _target.height == size.y) return;
            if (_target)
            {
                _camera.targetTexture = null;
                _target.Release();
                Destroy(_target);
            }

            _target = new RenderTexture(size.x, size.y, 24, RenderTextureFormat.ARGB32)
            {
                name = "Model capture",
                filterMode = FilterMode.Point,
                useMipMap = false,
                antiAliasing = 1,
            };
            _target.Create();
            _camera.targetTexture = _target;
            _material.SetTexture(CaptureId, _target);
        }

        private static float Floor(float value) => Mathf.Floor(value * Pixels) / Pixels;
        private static float Ceil(float value) => Mathf.Ceil(value * Pixels) / Pixels;
    }
}
