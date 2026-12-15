using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
#if UNITY_EDITOR
using UnityEditor;
#endif

namespace Core.World
{
    /// <summary>
    /// A debug view of the terrain in 3D, for the Scene view only: blocks at the material map's resolution
    /// (<see cref="GroundMaterialMap.CellsPerTile"/> per tile), raised by the height field towards -Z, one unit per level,
    /// in the same world coordinates as the game, so characters, trees and the house stand on it. Tops take a flat color
    /// per ground material, a little brighter per level; cliff faces are grey, shaded by the way they face. The game
    /// camera never draws it, and while it shows, the Scene view hides what would cover it: the flat land quad and the
    /// canvas showing the game image, which the Scene view draws as a huge rectangle at the origin.
    /// </summary>
    public sealed class TerrainPreview : MonoBehaviour
    {
        private Mesh _mesh;
        private Material _material;
        private GameObject _land;
        private LowResCamera _camera;
        private Transform _surfaceTransform;

        /// <summary>Builds the mesh and starts drawing it into every Scene view, hiding the land and the camera's game
        /// image there.</summary>
        public void Show(TerrainHeightField heights, GroundMaterialMap materials, Material material, GameObject land,
            LowResCamera pixelCamera, MeshCollider collision)
        {
            if (!material) throw new ArgumentNullException(nameof(material), "The terrain preview needs its material.");
            // The legacy course has only a height field. On imported maps, show the mesh the capsule hits.
            _mesh = collision ? BuildCollisionPreview(collision.sharedMesh, materials) : Build(heights, materials);
            _surfaceTransform = collision ? collision.transform : transform;
            _material = material;
            _land = land;
            _camera = pixelCamera;
        }

        // The camera creates its output in its own Awake, so it is hidden once every object has woken.
        private void Start()
        {
#if UNITY_EDITOR
            SceneVisibilityManager.instance.Hide(_land, true);
            SceneVisibilityManager.instance.Hide(_camera.Output, true);
            RenderPipelineManager.beginCameraRendering += DrawInSceneView;
#endif
        }

        // Queued just before each camera renders, as Scene views render on their own schedule; only Scene views draw it.
        private void DrawInSceneView(ScriptableRenderContext context, UnityEngine.Camera camera)
        {
            if (camera.cameraType != CameraType.SceneView) return;
            Graphics.DrawMesh(_mesh, _surfaceTransform.localToWorldMatrix, _material, gameObject.layer, camera);
        }

        private void OnDestroy()
        {
            RenderPipelineManager.beginCameraRendering -= DrawInSceneView;
            if (_mesh) Destroy(_mesh);
        }

        /// <summary>Colors of the ground materials' tops, in <see cref="GroundMaterial"/> order.</summary>
        private static readonly Color[] TopColors =
        {
            new(0.86f, 0.78f, 0.55f), // Sand
            new(0.58f, 0.42f, 0.26f), // Dirt
            new(0.40f, 0.30f, 0.20f), // Mud
            new(0.62f, 0.62f, 0.58f), // Gravel
            new(0.52f, 0.52f, 0.55f), // Stone
            new(0.36f, 0.44f, 0.22f), // ForestFloor
            new(0.42f, 0.66f, 0.30f), // Grass
            new(0.70f, 0.64f, 0.56f), // Cobblestone
        };

        private static readonly Color FaceColor = new(0.46f, 0.42f, 0.38f);

        private static Mesh BuildCollisionPreview(Mesh source, GroundMaterialMap materials)
        {
            var mesh = Instantiate(source);
            mesh.name = "Terrain collision preview";
            var vertices = mesh.vertices;
            var triangles = mesh.triangles;
            var colors = new Color[vertices.Length];
            for (int i = 0; i < triangles.Length; i += 3)
            {
                int a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
                var normal = Vector3.Cross(vertices[b] - vertices[a], vertices[c] - vertices[a]).normalized;
                var center = (vertices[a] + vertices[b] + vertices[c]) / 3;
                int x = Mathf.Clamp(Mathf.FloorToInt(center.x * GroundMaterialMap.CellsPerTile), 0, materials.Width - 1);
                int y = Mathf.Clamp(Mathf.FloorToInt(center.y * GroundMaterialMap.CellsPerTile), 0, materials.Height - 1);
                var color = normal.z < -0.5f ? TopColors[(int)materials.At(x, y)] : FaceColor;
                colors[a] = colors[b] = colors[c] = color.linear;
            }
            mesh.colors = colors;
            return mesh;
        }

        public static Mesh Build(TerrainHeightField heights, GroundMaterialMap materials)
        {
            if (TopColors.Length != GroundMaterialMap.MaterialCount)
                throw new InvalidOperationException("The terrain preview needs a color for every ground material.");
            const int texelsPerCell = TerrainHeightField.TexelsPerTile / GroundMaterialMap.CellsPerTile;
            const float cell = 1f / GroundMaterialMap.CellsPerTile;
            int width = materials.Width, height = materials.Height;
            var levels = new float[width * height];
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
                levels[y * width + x] = heights.Heights[(y * texelsPerCell + texelsPerCell / 2) * heights.Width + x * texelsPerCell + texelsPerCell / 2];

            var vertices = new List<Vector3>();
            var colors = new List<Color>();
            var triangles = new List<int>();
            var brightest = Mathf.Max(1, heights.TopLevel);
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                var h = levels[y * width + x];
                float x0 = x * cell, x1 = x0 + cell, y0 = y * cell, y1 = y0 + cell;
                var top = TopColors[(int)materials.At(x, y)] * Mathf.Lerp(0.8f, 1.1f, h / brightest);
                top.a = 1;
                // Vertex colors are not converted from sRGB like textures, so they are given in linear space.
                top = top.linear;
                Quad(new Vector3(x0, y0, -h), new Vector3(x0, y1, -h), new Vector3(x1, y1, -h), new Vector3(x1, y0, -h), top);

                // Faces between this cell and its east and north neighbours, facing the lower one.
                if (x + 1 < width) Face(h, levels[y * width + x + 1], new Vector2(x1, y0), new Vector2(x1, y1), 0.75f);
                if (y + 1 < height) Face(h, levels[(y + 1) * width + x], new Vector2(x0, y1), new Vector2(x1, y1), 0.6f);
            }

            var mesh = new Mesh { name = "Terrain preview", indexFormat = IndexFormat.UInt32 };
            mesh.SetVertices(vertices);
            mesh.SetColors(colors);
            mesh.SetTriangles(triangles, 0);
            mesh.RecalculateBounds();
            return mesh;

            void Face(float a, float b, Vector2 from, Vector2 to, float shade)
            {
                if (Mathf.Approximately(a, b)) return;
                var color = (FaceColor * shade).linear;
                color.a = 1;
                float low = Mathf.Min(a, b), high = Mathf.Max(a, b);
                Quad(new Vector3(from.x, from.y, -low), new Vector3(from.x, from.y, -high),
                    new Vector3(to.x, to.y, -high), new Vector3(to.x, to.y, -low), color);
            }

            void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d, Color color)
            {
                var start = vertices.Count;
                vertices.Add(a); vertices.Add(b); vertices.Add(c); vertices.Add(d);
                for (var i = 0; i < 4; i++) colors.Add(color);
                triangles.Add(start); triangles.Add(start + 1); triangles.Add(start + 2);
                triangles.Add(start); triangles.Add(start + 2); triangles.Add(start + 3);
            }
        }
    }
}
