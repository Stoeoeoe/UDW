using System;
using System.Collections.Generic;
using System.Linq;
using Core.Tile.Vulcanus;
using Core.Tile.Water;
using UnityEngine;
using UnityEngine.Tilemaps;

namespace Core.World
{
    /// <summary>
    /// Builds the scenery of a generated world from its maps: ground, cliffs, trees and a house, with their collision. Everything is
    /// placed at <see cref="Origin"/>, the world position of the maps' south-west corner, so collision covers the tiles
    /// where they are drawn, like imported maps' tile colliders. Created objects and assets are owned and destroyed with
    /// <see cref="Dispose"/>.
    /// </summary>
    public sealed class Scenery : IDisposable
    {
        public Vector2 Origin { get; }

        private readonly WorldMaps _maps;
        private readonly Transform _parent;
        private readonly List<UnityEngine.Object> _owned = new();

        public Scenery(WorldMaps maps, Vector2 origin, Transform parent)
        {
            _maps = maps;
            Origin = origin;
            _parent = parent;
        }

        public void Dispose()
        {
            // Outside play mode (the editor's island preview) only immediate destruction is allowed.
            foreach (var owned in _owned)
                if (Application.isPlaying) UnityEngine.Object.Destroy(owned);
                else UnityEngine.Object.DestroyImmediate(owned);
            _owned.Clear();
        }

        internal void TransferAssets(Action<UnityEngine.Object> add)
        {
            foreach (var asset in _owned) add(asset);
            _owned.Clear();
        }

        /// <summary>
        /// The land, drawn by the land shader from a height field on one flat quad covering the land's screen area: the
        /// painted ground (<see cref="GroundCanvas"/>), and behind the cliff meshes (<see cref="CreateCliffs"/>) the ground
        /// in front of each face, filling any gap. The scenery takes over the ground's texture and destroys it.
        /// </summary>
        /// <returns>The land object.</returns>
        /// <param name="seaLevel">Height of the sea's surface in levels, below which ground is drawn plain; none without a sea.</param>
        public GameObject CreateLand(TerrainHeightField heights, GroundMaterialMap materials, GroundCanvas ground,
            Material landMaterial, float? seaLevel = null)
        {
            if (heights.Width != _maps.Width * TerrainHeightField.TexelsPerTile
                || heights.Height != _maps.Height * TerrainHeightField.TexelsPerTile)
                throw new ArgumentException("The height field must cover the world maps.", nameof(heights));
            if (materials.Width != _maps.Width * GroundMaterialMap.CellsPerTile
                || materials.Height != _maps.Height * GroundMaterialMap.CellsPerTile)
                throw new ArgumentException("The material map must cover the world maps.", nameof(materials));

            var heightMap = heights.CreateTexture();
            var materialMap = materials.CreateTexture();
            var painted = ground.Texture;
            var material = new Material(landMaterial);
            material.SetTexture("_HeightMap", heightMap);
            material.SetTexture("_MaterialMap", materialMap);
            material.SetTexture("_PaintedGround", painted);
            material.SetFloat("_TopLevel", heights.TopLevel);
            material.SetFloat("_SeaLevel", seaLevel ?? -1);

            // Height h shows h higher on screen, so the quad reaches the highest level above the maps' north edge.
            float width = _maps.Width, height = _maps.Height + heights.TopLevel + 1;
            var mesh = new Mesh { name = "Land" };
            mesh.SetVertices(new[] { new Vector3(0, 0), new Vector3(0, height), new Vector3(width, height), new Vector3(width, 0) });
            mesh.SetTriangles(new[] { 0, 1, 2, 0, 2, 3 }, 0);
            mesh.RecalculateBounds();
            _owned.Add(heightMap);
            _owned.Add(materialMap);
            _owned.Add(painted);
            _owned.Add(material);
            _owned.Add(mesh);
            return Create("Land", mesh, material);
        }

        /// <summary>
        /// Cliffs as meshes along the terrain's smoothed outlines (<see cref="CliffOutlines"/>, <see cref="CliffMeshBuilder"/>).
        /// The lips along their tops show the land's painted ground.
        /// </summary>
        /// <param name="lowestLevel">The lowest level whose drops become cliffs.</param>
        /// <returns>The traced outlines, which collision follows too (<see cref="CreateCliffCollision"/>).</returns>
        public List<CliffCurve> CreateCliffs(GameObject land, TerrainHeightField heights, CliffDefinition definition,
            Material cliffMaterial, Material shadowMaterial, int lowestLevel)
        {
            if (!definition.side || !Mathf.IsPowerOfTwo(definition.side.height) ||
                definition.side.width % (16 * definition.side.height) != 0)
                throw new ArgumentException("Cliff wall rock needs 16 equal groups of power-of-two square blocks.", nameof(definition));
            const int growthBlock = TerrainHeightField.TexelsPerTile;
            if (definition.growth && (definition.growth.height != growthBlock || definition.growth.width % growthBlock != 0))
                throw new ArgumentException("Cliff growth needs a row of 16 x 16 blocks.", nameof(definition));
            var landMaterial = land.GetComponent<MeshRenderer>().sharedMaterial;

            var curves = CliffOutlines.Trace(heights, _maps, lowestLevel);
            var mesh = CliffMeshBuilder.Build(curves, heights, definition);
            var material = new Material(cliffMaterial);
            material.SetTexture("_Side", definition.side);
            material.SetFloat("_HasGrowth", definition.growth ? 1 : 0);
            if (definition.growth) material.SetTexture("_Growth", definition.growth);
            material.SetTexture("_PaintedGround", landMaterial.GetTexture("_PaintedGround"));
            material.SetColor("_LipTint", definition.lipTint);
            var outlines = new Material(shadowMaterial);
            outlines.SetColor("_OutlineTint", definition.outlineTint);
            _owned.Add(mesh);
            _owned.Add(material);
            _owned.Add(outlines);
            var cliffs = Create("Cliffs", mesh, material);
            cliffs.GetComponent<MeshRenderer>().sharedMaterials = new[] { material, outlines };
            return curves;
        }

        /// <summary>
        /// Cliff collision along the cliff meshes' outlines: drops of one level become one-way ledges, solid from the
        /// lower ground so nothing walks into the face, open from the higher ground so a character drops down; taller
        /// drops become solid walls, and the map's border is solid. Ledges are grouped by the direction of their high
        /// side. Each ledge's <see cref="PlatformEffector2D"/> faces the low ground. Collision runs along each wall's foot, so a leaning wall
        /// keeps characters off the rock it shows on the lower ground. Only the top outline of stacked drops collides, and
        /// a ladder's face stays open. Beside a ramp, a wall collides where it drops more than half a level.
        /// </summary>
        /// <returns>The ledges, which a jump passes over.</returns>
        public List<Collider2D> CreateCliffCollision(IReadOnlyList<CliffCurve> curves, TerrainHeightField heights,
            CliffDefinition definition)
        {
            const float texel = 1f / TerrainHeightField.TexelsPerTile;
            var solid = new GameObject("Cliff collision");
            solid.transform.SetParent(_parent, false);
            solid.transform.position = Origin;
            AddEdges(solid, heights, static (a, b) => float.IsNegativeInfinity(a) != float.IsNegativeInfinity(b));

            // Runs of points by what they become: 0 to 3 ledges by the side the high ground lies on (north, south, east,
            // west), 4 solid.
            var runs = new List<(int Kind, List<Vector2> Points)>();
            foreach (var curve in curves)
            {
                var count = curve.Points.Count;
                var segments = curve.Closed ? count : count - 1;
                var wall = CliffMeshBuilder.ResolveWall(curve, heights, definition);
                List<Vector2> run = null;
                var runKind = -1;
                for (var i = 0; i < segments; i++)
                // A straightened outline may run in one segment past a ladder or a change of drop, so each is judged in
                // pieces of at most a quarter tile.
                for (var piece = 0; piece < Pieces(i); piece++)
                {
                    var pieces = Pieces(i);
                    var start = wall[i];
                    var end = wall[(i + 1) % count];
                    float startFraction = (float)piece / pieces;
                    float endFraction = (float)(piece + 1) / pieces;
                    Vector2 a = Vector2.Lerp(start.Lip, end.Lip, startFraction), b = Vector2.Lerp(start.Lip, end.Lip, endFraction);
                    Vector2 footA = Vector2.Lerp(start.Foot, end.Foot, startFraction), footB = Vector2.Lerp(start.Foot, end.Foot, endFraction);
                    var middle = (a + b) * 0.5f;
                    var low = new Vector2(b.y - a.y, a.x - b.x).normalized;
                    // The ground behind sits above this level under a taller cliff's wall; beside a ramp it sits lower.
                    // An outline strays up to four texels from the texel borders, so the ground is read at three distances.
                    var top = Mathf.Max(Ground(middle, -low, 1.5f), Ground(middle, -low, 3), Ground(middle, -low, 4.5f));
                    var drop = top - Mathf.Min(Ground(middle, low, 1.5f), Ground(middle, low, 3), Ground(middle, low, 4.5f));
                    var kind = top > curve.Level + 0.25f || AtLadder(middle) || drop <= 0.5f
                        ? -1
                        : drop > OneLevel ? 4
                        : Mathf.Abs(low.y) >= Mathf.Abs(low.x) ? (low.y < 0 ? 0 : 1)
                        : low.x < 0 ? 2 : 3;
                    if (kind != runKind)
                    {
                        run = kind < 0 ? null : new List<Vector2> { footA };
                        if (run != null) runs.Add((kind, run));
                        runKind = kind;
                    }

                    run?.Add(footB);
                }

                int Pieces(int segment) => Mathf.Max(1, Mathf.CeilToInt(
                    Vector2.Distance(curve.Points[segment], curve.Points[(segment + 1) % count]) * texel / 0.25f));
            }

            foreach (var (kind, points) in runs)
                if (kind == 4) CreateEdge(solid, points);

            var names = new[] { "north", "south", "east", "west" };
            var turns = new[] { 180f, 0f, 90f, -90f };
            var ledges = new List<Collider2D>();
            for (var i = 0; i < 4; i++)
            {
                var holder = new GameObject($"Ledges (high to the {names[i]})");
                holder.transform.SetParent(_parent, false);
                holder.transform.position = Origin;
                foreach (var (kind, points) in runs)
                {
                    if (kind != i) continue;
                    var edge = CreateEdge(holder, points);
                    edge.usedByEffector = true;
                    ledges.Add(edge);
                    var effector = edge.gameObject.AddComponent<PlatformEffector2D>();
                    effector.useOneWay = true;
                    effector.surfaceArc = 180;
                    effector.rotationalOffset = turns[i];
                }
            }

            return ledges;

            float Ground(Vector2 point, Vector2 direction, float texels) => heights.GroundHeight(point + direction * (texels * texel));

            // A ladder's face runs along the north edge of its foot tile.
            bool AtLadder(Vector2 point)
            {
                foreach (var foot in _maps.Ladders)
                    if (point.x > foot.x && point.x < foot.x + 1 && Mathf.Abs(point.y - (foot.y + 1)) < 0.3f)
                        return true;
                return false;
            }
        }

        /// <summary>Height of the sea's surface, in levels: one texel below the lowest land, so a beach meets the water.</summary>
        public const float SeaLevel = 1 - 1f / TerrainHeightField.TexelsPerTile;

        /// <summary>How far from land the sea measures its distances, in pixels; further out is open sea.</summary>
        public const float SeaShoreRange = 96;

        /// <summary>
        /// The sea: a flat surface at <see cref="SeaLevel"/> over the whole map, drawn with the World/Ocean shader, whose
        /// material holds its look. The ocean water profile gives the animation rate, swell direction and interactions.
        /// Land, all at level 1 or above, hides it through the depth test. A non-zero swell direction (the map's) replaces
        /// the profile's.
        /// </summary>
        public GameObject CreateSea(TerrainHeightField heights, WaterProfile profile, Material oceanMaterial, Vector2 swellDirection,
            out Texture2D distances)
        {
            profile.Validate();
            if (profile.material.shader.name != WaterProfile.OceanShaderName)
                throw new ArgumentException($"The sea needs an ocean water profile, not '{profile.name}'.", nameof(profile));
            if (profile.oceanBeachSlopePixels > SeaShoreRange)
                throw new ArgumentException(
                    $"Water profile '{profile.name}' reaches further from the shore than the sea's {SeaShoreRange} pixels.", nameof(profile));

            distances = ShoreDistances.CreateTexture(heights, SeaShoreRange);
            var mesh = new Mesh { name = "Sea" };
            float width = _maps.Width, height = _maps.Height, z = -SeaLevel;
            mesh.SetVertices(new[] { new Vector3(0, 0, z), new Vector3(0, height, z), new Vector3(width, height, z), new Vector3(width, 0, z) });
            mesh.SetTriangles(new[] { 0, 1, 2, 0, 2, 3 }, 0);
            mesh.RecalculateBounds();
            _owned.Add(distances);
            _owned.Add(mesh);

            var sea = Create("Sea", mesh, oceanMaterial);
            ApplyWater(sea.GetComponent<MeshRenderer>(), profile, distances, SeaShoreRange, swellDirection);
            return sea;
        }

        internal static void ApplyWater(MeshRenderer renderer, WaterProfile profile, Texture2D distances, float range,
            Vector2 swellDirection = default)
        {
            var properties = new MaterialPropertyBlock();
            profile.Apply(properties, LowResCamera.PixelsPerUnit);
            if (swellDirection != Vector2.zero) profile.ApplySwellDirection(properties, swellDirection);
            properties.SetTexture("_ShoreDistances", distances);
            properties.SetFloat("_ShoreRange", range);
            renderer.SetPropertyBlock(properties);
        }

        /// <summary>
        /// Walls around the land a character could reach by dropping or jumping but never walk out of again: along every
        /// tile border between the walkable area (<see cref="WalkableArea"/>) and land outside it. Blocked tiles (water,
        /// trees, houses) have their own collision and get no wall.
        /// </summary>
        public void CreateEnclosure(HashSet<Vector2Int> walkable, IReadOnlyCollection<Vector2Int> blocked)
        {
            const int scale = TerrainHeightField.TexelsPerTile / CollisionCell;
            var closed = new HashSet<Vector2Int>(blocked);
            bool OutOfReach(Vector2Int tile) =>
                tile.x >= 0 && tile.y >= 0 && tile.x < _maps.Width && tile.y < _maps.Height
                && !walkable.Contains(tile) && !closed.Contains(tile);
            var segments = new List<(Vector2Int a, Vector2Int b)>();
            foreach (var tile in walkable)
            {
                var corner = tile * scale;
                if (OutOfReach(tile + Vector2Int.left)) segments.Add((corner, corner + Vector2Int.up * scale));
                if (OutOfReach(tile + Vector2Int.right)) segments.Add((corner + Vector2Int.right * scale, corner + Vector2Int.one * scale));
                if (OutOfReach(tile + Vector2Int.down)) segments.Add((corner, corner + Vector2Int.right * scale));
                if (OutOfReach(tile + Vector2Int.up)) segments.Add((corner + Vector2Int.up * scale, corner + Vector2Int.one * scale));
            }

            var collision = new GameObject("Enclosure");
            collision.transform.SetParent(_parent, false);
            collision.transform.position = Origin;
            AddPolylines(collision, segments);
        }

        /// <summary>
        /// Collision along the drawn shore, where ground at or above <see cref="SeaLevel"/> meets ground below it, so
        /// nothing walks or drops into the water. It follows the smoothed outline in steps of one collision cell, like
        /// the cliffs, rather than the tile borders, which the rounded shore crosses.
        /// </summary>
        public void CreateShoreCollision(TerrainHeightField heights)
        {
            var collision = new GameObject("Shore collision");
            collision.transform.SetParent(_parent, false);
            collision.transform.position = Origin;
            AddEdges(collision, heights, static (a, b) =>
                !float.IsNegativeInfinity(a) && !float.IsNegativeInfinity(b) && a < SeaLevel != b < SeaLevel);
        }

        /// <summary>
        /// Adds island blockers in map coordinates under the physical terrain root. Shore and enclosure walls use the
        /// same paths as their 2D counterparts; ponds and trees use their gameplay tile footprints.
        /// </summary>
        public void CreateIslandBlockers(Transform parent, TerrainHeightField heights,
            IEnumerable<Vector2Int> trees, IEnumerable<Vector2Int> water)
        {
            float bottom = -1, top = heights.TopLevel + 2;
            foreach (var name in new[] { "Shore collision", "Enclosure" })
            {
                var vertices = new List<Vector3>();
                var triangles = new List<int>();
                foreach (var edge in _parent.Find(name).GetComponentsInChildren<EdgeCollider2D>())
                {
                    var points = edge.points;
                    for (var i = 1; i < points.Length; i++)
                    {
                        var a = points[i - 1] + edge.offset;
                        var b = points[i] + edge.offset;
                        int first = vertices.Count;
                        vertices.Add(new Vector3(a.x, a.y, -bottom));
                        vertices.Add(new Vector3(b.x, b.y, -bottom));
                        vertices.Add(new Vector3(b.x, b.y, -top));
                        vertices.Add(new Vector3(a.x, a.y, -top));
                        // Walls must block from either side, including a drop into an enclosed pocket.
                        triangles.AddRange(new[] { first, first + 1, first + 2, first, first + 2, first + 3,
                            first + 2, first + 1, first, first + 3, first + 2, first });
                    }
                }

                if (vertices.Count > 0)
                {
                    var mesh = new Mesh { name = $"3D {name}", indexFormat = UnityEngine.Rendering.IndexFormat.UInt32 };
                    mesh.SetVertices(vertices);
                    mesh.SetTriangles(triangles, 0);
                    mesh.RecalculateBounds();
                    _owned.Add(mesh);
                    var walls = new GameObject($"3D {name}", typeof(MeshCollider));
                    walls.transform.SetParent(parent, false);
                    walls.GetComponent<MeshCollider>().sharedMesh = mesh;
                }
            }

            foreach (var tile in trees) AddTile(tile, "Tree collision");
            foreach (var tile in water)
                if (!_maps.Sea[tile.y * _maps.Width + tile.x]) AddTile(tile, "Pond collision");

            void AddTile(Vector2Int tile, string name)
            {
                var holder = new GameObject($"{name} {tile.x},{tile.y}", typeof(BoxCollider));
                holder.transform.SetParent(parent, false);
                var box = holder.GetComponent<BoxCollider>();
                box.center = new Vector3(tile.x + 0.5f, tile.y + 0.5f, -(bottom + top) * 0.5f);
                box.size = new Vector3(1, 1, top - bottom);
            }
        }

        /// <summary>
        /// A ladder sprite (pivot at its bottom centre, one level tall) leaning on the face above each ladder's foot,
        /// just in front of it.
        /// </summary>
        public void CreateLadders(IGroundHeight ground, Sprite ladder, Material spriteMaterial)
        {
            foreach (var foot in _maps.Ladders)
            {
                var root = new GameObject($"Ladder {foot.x},{foot.y}");
                root.transform.SetParent(_parent, false);
                // A little in front of its face, so it shows in front of a cliff mesh's wall too (CliffMeshBuilder).
                root.transform.position = Origin + new Vector2(foot.x + 0.5f, foot.y + 1 - 0.07f);
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                visual.GetComponent<SpriteRenderer>().sprite = ladder;
                visual.GetComponent<UprightSprite>().Bind(ground, spriteMaterial, Origin);
            }
        }

        public void CreateTrees(IEnumerable<Vector2Int> tiles, IGroundHeight ground, VulcanusObjectAsset tree, Vector2Int groundPixel,
            TreeProxy proxy, Material hybridMaterial)
        {
            var sprite = ComposeObjectSprite(tree, groundPixel);
            foreach (var tile in tiles)
            {
                var foot = Origin + tile + new Vector2(0.5f, 0.5f);
                var root = new GameObject($"Tree {tile.x},{tile.y}");
                root.transform.SetParent(_parent, false);
                root.transform.position = foot;
                // A tree blocks its whole tile.
                root.AddComponent<BoxCollider2D>().size = Vector2.one;
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                var baseHeight = ground.GroundHeight(tile + new Vector2(0.5f, 0.5f));
                var material = new Material(hybridMaterial);
                material.SetVector("_ProxyCenter", new Vector4(foot.x, foot.y, baseHeight + proxy.canopyCenter));
                material.SetVector("_ProxyRadii", new Vector4(proxy.canopyRadius, proxy.canopyHalfHeight));
                _owned.Add(material);
                visual.GetComponent<SpriteRenderer>().sprite = sprite;
                visual.GetComponent<UprightSprite>().Bind(ground, material, Origin);
            }
        }

        /// <summary>Distance from a pond's shore, in pixels, beyond which its water is all the same depth.</summary>
        public const float PondShoreRange = 24;

        /// <summary>
        /// The island's ponds. Copies of its drawn water layers (<see cref="VulcanusImportedMap.DrawnWater"/>) sit on a grid at
        /// the logical cells, so their gameplay tiles block the way and mark freshwater as on imported maps; their drawn
        /// surfaces and banks are hidden, as the ground painter paints the banks into the ground. The water itself
        /// is drawn in the sea's look by the pond material (World/Pond, still water without surf), over a muddy bed the ground painter
        /// lays under it (<see cref="GroundPainter"/>): one mesh over each body's pixels
        /// at its level (<see cref="BakedIsland.PondLevel(IEnumerable{Vector2Int}, WorldMaps, string)"/>), deepening with
        /// the distance from its shore, at the sea profile's pixel size and animation rate.
        /// </summary>
        /// <param name="water">The ponds' water (<see cref="BakedIsland.PondWater"/>).</param>
        /// <param name="ponds">How many ponds the water holds.</param>
        public MeshRenderer[] CreatePonds(IReadOnlyList<Tilemap> layers, byte[] water, int ponds, Material pondMaterial,
            WaterProfile seaProfile, out Texture2D distances)
        {
            distances = null;
            if (layers.Count == 0) return Array.Empty<MeshRenderer>();
            var grid = new GameObject("Ponds", typeof(Grid));
            grid.transform.SetParent(_parent, false);
            foreach (var source in layers)
            {
                var layer = UnityEngine.Object.Instantiate(source.gameObject, grid.transform, false);
                layer.name = source.name;
                // The water is drawn below, and the banks are painted into the ground (GroundPainter); the layer's gameplay
                // tiles stay.
                foreach (Transform part in layer.transform) part.gameObject.SetActive(false);
            }
            if (ponds == 0) return Array.Empty<MeshRenderer>();

            const int pixels = LowResCamera.PixelsPerUnit;
            int width = _maps.Width * pixels, height = _maps.Height * pixels;
            distances = PondDistances(water, width, height);
            _owned.Add(distances);
            var renderers = new List<MeshRenderer>(ponds);
            for (var pond = 1; pond <= ponds; pond++)
            {
                var id = (byte)pond;
                var tiles = new HashSet<Vector2Int>();
                for (var y = 0; y < height; y++)
                for (var x = 0; x < width; x++)
                    if (water[y * width + x] == id) tiles.Add(new Vector2Int(x / pixels, y / pixels));
                if (tiles.Count == 0) continue;
                var level = BakedIsland.PondLevel(tiles, _maps, $"pond {pond}");
                var mesh = PondMesh(water, width, height, id, -level - 0.02f);
                _owned.Add(mesh);
                var renderer = Create($"Pond water {pond}", mesh, pondMaterial).GetComponent<MeshRenderer>();
                ApplyWater(renderer, seaProfile, distances, PondShoreRange);
                renderers.Add(renderer);
            }
            return renderers.ToArray();
        }

        /// <summary>
        /// Each pond pixel's distance to the nearest dry pixel, capped at <see cref="PondShoreRange"/>; dry pixels are 0.
        /// One texel per world pixel, as the ocean shader reads the sea's shore distances.
        /// </summary>
        private static Texture2D PondDistances(byte[] water, int width, int height)
        {
            // Two chamfer passes, a straight step costing 1 and a diagonal 1.4.
            var distance = new float[water.Length];
            for (var i = 0; i < water.Length; i++) distance[i] = water[i] == 0 ? 0 : PondShoreRange;
            void Relax(int x, int y, int dx, int dy, float cost)
            {
                int nx = x + dx, ny = y + dy;
                var neighbour = nx < 0 || ny < 0 || nx >= width || ny >= height ? 0 : distance[ny * width + nx];
                var index = y * width + x;
                distance[index] = Mathf.Min(distance[index], neighbour + cost);
            }
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                if (water[y * width + x] == 0) continue;
                Relax(x, y, -1, 0, 1); Relax(x, y, 0, -1, 1); Relax(x, y, -1, -1, 1.4f); Relax(x, y, 1, -1, 1.4f);
            }
            for (var y = height - 1; y >= 0; y--)
            for (var x = width - 1; x >= 0; x--)
            {
                if (water[y * width + x] == 0) continue;
                Relax(x, y, 1, 0, 1); Relax(x, y, 0, 1, 1); Relax(x, y, 1, 1, 1.4f); Relax(x, y, -1, 1, 1.4f);
            }

            var texture = new Texture2D(width, height, TextureFormat.RFloat, false, true)
            {
                name = "Pond shore distances",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixelData(distance, 0);
            texture.Apply(false, true);
            return texture;
        }

        /// <summary>A flat mesh over a pond body's pixels, one quad per run of them along each row, in tile units.</summary>
        private static Mesh PondMesh(byte[] water, int width, int height, byte id, float z)
        {
            const float pixel = 1f / LowResCamera.PixelsPerUnit;
            var vertices = new List<Vector3>();
            var triangles = new List<int>();
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                if (water[y * width + x] != id || (x > 0 && water[y * width + x - 1] == id)) continue;
                var end = x;
                while (end + 1 < width && water[y * width + end + 1] == id) end++;
                var first = vertices.Count;
                vertices.Add(new Vector3(x * pixel, y * pixel, z));
                vertices.Add(new Vector3(x * pixel, (y + 1) * pixel, z));
                vertices.Add(new Vector3((end + 1) * pixel, (y + 1) * pixel, z));
                vertices.Add(new Vector3((end + 1) * pixel, y * pixel, z));
                triangles.AddRange(new[] { first, first + 1, first + 2, first, first + 2, first + 3 });
            }
            var mesh = new Mesh { name = "Pond water", indexFormat = UnityEngine.Rendering.IndexFormat.UInt32 };
            mesh.SetVertices(vertices);
            mesh.SetTriangles(triangles, 0);
            mesh.RecalculateBounds();
            return mesh;
        }

        public void CreateDecorations(IEnumerable<(Sprite Sprite, Vector2 GroundPoint)> decorations, IGroundHeight ground,
            Material spriteMaterial)
        {
            foreach (var (sprite, groundPoint) in decorations)
            {
                var root = new GameObject($"{sprite.name} {_parent.childCount}");
                root.transform.SetParent(_parent, false);
                root.transform.position = Origin + groundPoint;
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                visual.GetComponent<SpriteRenderer>().sprite = sprite;
                visual.GetComponent<UprightSprite>().Bind(ground, spriteMaterial, Origin);
            }
        }

        public void CreatePlaceholders(IReadOnlyList<(string Name, Vector2 GroundPoint)> placeholders, IGroundHeight ground)
        {
            if (placeholders.Count == 0) return;
            var font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");

            foreach (var (name, groundPoint) in placeholders)
            {
                var root = new GameObject($"{name} {_parent.childCount}");
                root.transform.SetParent(_parent, false);
                var position = Origin + groundPoint;
                root.transform.SetPositionAndRotation(new Vector3(position.x, position.y, -ground.GroundHeight(groundPoint)),
                    Quaternion.Euler(-90, 0, 0));
                CreateText(root.transform, "Marker", "■", new Color32(255, 32, 154, 255), 48, 0);
                CreateText(root.transform, "Label", name, Color.white, 32, 0.625f);
            }

            void CreateText(Transform parent, string objectName, string value, Color color, int fontSize, float height)
            {
                var child = new GameObject(objectName, typeof(MeshRenderer), typeof(TextMesh));
                child.transform.SetParent(parent, false);
                child.transform.localPosition = Vector3.up * height;
                var text = child.GetComponent<TextMesh>();
                text.font = font;
                text.GetComponent<MeshRenderer>().sharedMaterial = font.material;
                text.anchor = TextAnchor.LowerCenter;
                text.alignment = TextAlignment.Center;
                text.color = color;
                text.fontSize = fontSize;
                text.characterSize = 0.2f;
                text.richText = false;
                text.text = value;
            }
        }

        public void CreateHouse(HouseSpec spec, int level, Texture2D kit, Material houseMaterial)
        {
            var texture = HouseBuilder.ComposeTexture(kit, spec);
            var mesh = HouseBuilder.BuildMesh(spec, level, texture);
            _owned.Add(texture);
            _owned.Add(mesh);
            var material = new Material(houseMaterial) { mainTexture = texture };
            _owned.Add(material);
            var house = Create("House", mesh, material);
            var footprint = spec.Footprint;
            var collider = house.AddComponent<BoxCollider2D>();
            collider.offset = footprint.center;
            collider.size = footprint.size;
        }

        /// <summary>A baked building on its ground level, with a solid box on each tile it blocks.</summary>
        public void CreateBuilding(VulcanusImportedMap.PlacedBuilding placed, int level, IEnumerable<Vector2Int> blocked)
        {
            var building = UnityEngine.Object.Instantiate(placed.building.gameObject, _parent, false);
            building.name = $"{placed.building.BuildingId} ({placed.instanceId})";
            building.transform.position = (Vector3)(Origin + placed.origin) + Vector3.back * level;
            foreach (var tile in blocked)
            {
                var box = building.AddComponent<BoxCollider2D>();
                box.offset = tile - placed.origin + new Vector2(0.5f, 0.5f);
                box.size = Vector2.one;
            }
        }

        /// <summary>Texels per side of the cells collision is traced on.</summary>
        private const int CollisionCell = 4;

        /// <summary>Levels between two neighbouring collision cells above which a cliff is taller than one level.</summary>
        private const float OneLevel = 1.5f;

        /// <summary>
        /// Edges between neighbouring cells of the height field that the rule makes solid, given both cells' heights
        /// (negative infinity outside the map), following the smoothed outlines in steps of one cell and chained into
        /// polylines, one edge collider each.
        /// </summary>
        private static void AddEdges(GameObject holder, TerrainHeightField heights, Func<float, float, bool> solid)
        {
            int width = heights.Width / CollisionCell, height = heights.Height / CollisionCell;
            float HeightAt(int x, int y) =>
                x < 0 || y < 0 || x >= width || y >= height
                    ? float.NegativeInfinity
                    : heights.Heights[(y * CollisionCell + CollisionCell / 2) * heights.Width + x * CollisionCell + CollisionCell / 2];

            var segments = new List<(Vector2Int a, Vector2Int b)>();
            for (var y = 0; y <= height; y++)
            for (var x = 0; x <= width; x++)
            {
                if (y < height && solid(HeightAt(x - 1, y), HeightAt(x, y))) segments.Add((new Vector2Int(x, y), new Vector2Int(x, y + 1)));
                if (x < width && solid(HeightAt(x, y - 1), HeightAt(x, y))) segments.Add((new Vector2Int(x, y), new Vector2Int(x + 1, y)));
            }

            AddPolylines(holder, segments);
        }

        /// <summary>Chains cell-border segments into polylines and adds one edge collider per polyline.</summary>
        private static List<EdgeCollider2D> AddPolylines(GameObject holder, List<(Vector2Int a, Vector2Int b)> segments)
        {
            var colliders = new List<EdgeCollider2D>();
            var atPoint = new Dictionary<Vector2Int, List<int>>();
            for (var i = 0; i < segments.Count; i++)
            {
                Touch(segments[i].a, i);
                Touch(segments[i].b, i);
            }

            var used = new bool[segments.Count];
            var line = new List<Vector2Int>();
            for (var start = 0; start < segments.Count; start++)
            {
                if (used[start]) continue;
                used[start] = true;
                line.Clear();
                line.Add(segments[start].a);
                line.Add(segments[start].b);
                Extend(line);
                line.Reverse();
                Extend(line);

                var points = new List<Vector2>();
                for (var i = 0; i < line.Count; i++)
                {
                    // Keep only the corners of the polyline.
                    if (i > 0 && i < line.Count - 1 && line[i] - line[i - 1] == line[i + 1] - line[i]) continue;
                    points.Add((Vector2)line[i] / (TerrainHeightField.TexelsPerTile / CollisionCell));
                }

                colliders.Add(CreateEdge(holder, points));
            }

            return colliders;

            void Touch(Vector2Int point, int segment)
            {
                if (!atPoint.TryGetValue(point, out var list)) atPoint[point] = list = new List<int>();
                list.Add(segment);
            }

            // Follows unused segments from the last point of the chain until it closes or runs out.
            void Extend(List<Vector2Int> chain)
            {
                while (true)
                {
                    var end = chain[^1];
                    var next = -1;
                    foreach (var candidate in atPoint[end])
                        if (!used[candidate]) { next = candidate; break; }
                    if (next < 0) return;
                    used[next] = true;
                    chain.Add(segments[next].a == end ? segments[next].b : segments[next].a);
                }
            }
        }

        public Sprite CreateFootprintSprite()
        {
            // Heel, instep and toe, from the bottom row up. Alpha keeps the ground grain visible.
            byte[] sole = { 0, 180, 150, 0, 100, 80, 145, 255, 195, 100, 225, 145, 0, 110, 0 };
            var texture = new Texture2D(3, 5, TextureFormat.RGBA32, false) { name = "Boot sole", filterMode = FilterMode.Point };
            texture.SetPixels32(Array.ConvertAll(sole, a => new Color32(255, 255, 255, a)));
            texture.Apply(false, true);
            var sprite = Sprite.Create(texture, new Rect(0, 0, 3, 5), new Vector2(0.5f, 0.5f),
                LowResCamera.PixelsPerUnit, 0, SpriteMeshType.FullRect);
            _owned.Add(texture);
            _owned.Add(sprite);
            return sprite;
        }

        private static EdgeCollider2D CreateEdge(GameObject parent, List<Vector2> points)
        {
            var child = new GameObject($"Edge {parent.transform.childCount}", typeof(EdgeCollider2D));
            child.transform.SetParent(parent.transform, false);
            var collider = child.GetComponent<EdgeCollider2D>();
            collider.points = points.ToArray();
            return collider;
        }

        private GameObject Create(string name, Mesh mesh, Material material)
        {
            var created = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            created.transform.SetParent(_parent, false);
            created.transform.position = Origin;
            created.GetComponent<MeshFilter>().sharedMesh = mesh;
            var renderer = created.GetComponent<MeshRenderer>();
            renderer.sharedMaterial = material;
            return created;
        }

        /// <summary>One sprite from the tiles of a Vulcanus object (row 0 at the top), pivoted on its ground pixel.</summary>
        private Sprite ComposeObjectSprite(VulcanusObjectAsset source, Vector2Int groundPixel)
        {
            const int size = LowResCamera.PixelsPerUnit;
            var texture = new Texture2D(source.WidthTiles * size, source.HeightTiles * size, TextureFormat.RGBA32, false)
            {
                name = source.ObjectId,
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixels32(new Color32[texture.width * texture.height]);
            foreach (var part in source.Tiles)
            {
                var tile = TileSource(source.Tileset, part.tileIndex);
                texture.SetPixels(part.x * size, (source.HeightTiles - 1 - part.y) * size, size, size,
                    tile.Texture.GetPixels(tile.Rect.x, tile.Rect.y, size, size));
            }

            texture.Apply(false, true);
            var sprite = Sprite.Create(texture, new Rect(0, 0, texture.width, texture.height),
                new Vector2((float)groundPixel.x / texture.width, (float)groundPixel.y / texture.height), size, 0,
                SpriteMeshType.FullRect);
            _owned.Add(texture);
            _owned.Add(sprite);
            return sprite;
        }

        private static TileSource TileSource(VulcanusTilesetAsset tileset, int index)
        {
            if (!tileset.TryGetTile(index, out var tile) || !tile.sprite)
                throw new InvalidOperationException($"Tileset '{tileset.TilesetId}' has no sprite for tile {index}.");
            var rect = tile.sprite.textureRect;
            return new TileSource(tile.sprite.texture, new RectInt((int)rect.x, (int)rect.y, (int)rect.width, (int)rect.height));
        }
    }
}
