using System;
using System.Collections.Generic;
using Core.Tile.Vulcanus;
using Core.Tile.Water;
using UnityEngine;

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

        /// <summary>Sample tiles per ground material in the ground sheet.</summary>
        public const int GroundTileVariations = 4;

        /// <summary>
        /// The land, tops and cliff faces, drawn by the land shader from a height field on one flat quad covering the
        /// land's screen area. Tops take the material map and the ground sheet (one row of
        /// <see cref="GroundTileVariations"/> 16 px sample tiles per material, in <see cref="GroundMaterial"/> order from
        /// the top); faces take the cliff sheet (top face on the left half, body face on the right).
        /// </summary>
        /// <returns>The land object.</returns>
        /// <param name="seaLevel">Height of the sea's surface in levels, below which ground is drawn plain; none without a sea.</param>
        public GameObject CreateLand(TerrainHeightField heights, GroundMaterialMap materials, Texture2D groundTiles,
            Texture2D cliffTiles, Material landMaterial, float? seaLevel = null)
        {
            if (heights.Width != _maps.Width * TerrainHeightField.TexelsPerTile
                || heights.Height != _maps.Height * TerrainHeightField.TexelsPerTile)
                throw new ArgumentException("The height field must cover the world maps.", nameof(heights));
            if (materials.Width != _maps.Width * GroundMaterialMap.CellsPerTile
                || materials.Height != _maps.Height * GroundMaterialMap.CellsPerTile)
                throw new ArgumentException("The material map must cover the world maps.", nameof(materials));

            const int size = LowResCamera.PixelsPerUnit;
            if (groundTiles.width != GroundTileVariations * size || groundTiles.height != GroundMaterialMap.MaterialCount * size)
                throw new ArgumentException(
                    $"The ground sheet must hold {GroundTileVariations} tiles for each of the {GroundMaterialMap.MaterialCount} materials.",
                    nameof(groundTiles));

            var heightMap = heights.CreateTexture();
            var materialMap = materials.CreateTexture();
            var material = new Material(landMaterial);
            material.SetTexture("_HeightMap", heightMap);
            material.SetTexture("_MaterialMap", materialMap);
            material.SetTexture("_GroundTiles", groundTiles);
            material.SetTexture("_CliffTiles", cliffTiles);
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
            _owned.Add(material);
            _owned.Add(mesh);
            return Create("Land", mesh, material, null);
        }

        /// <summary>
        /// Cliffs as meshes along the terrain's smoothed outlines (<see cref="CliffOutlines"/>, proof of concept), in place
        /// of the edge art the land shader draws on tops; its own faces stay behind the walls.
        /// </summary>
        /// <param name="lowestLevel">The lowest level whose drops become cliffs.</param>
        /// <returns>The traced outlines, which collision follows too (<see cref="CreateCurveCollision"/>).</returns>
        public List<CliffCurve> CreateMeshCliffs(GameObject land, TerrainHeightField heights, GroundMaterialMap materials,
            Texture2D groundTiles, CliffDefinition definition, Material cliffMaterial, Material shadowMaterial, int lowestLevel)
        {
            if (!definition.face || !definition.side)
                throw new ArgumentException("The cliff definition needs its wall strip and side rock.", nameof(definition));
            land.GetComponent<MeshRenderer>().sharedMaterial.SetFloat("_EdgeMarks", 0);

            var curves = CliffOutlines.Trace(heights, _maps, lowestLevel);
            var mesh = CliffMeshBuilder.Build(curves, heights, definition);
            var materialMap = materials.CreateTexture();
            var material = new Material(cliffMaterial);
            material.SetTexture("_Face", definition.face);
            material.SetTexture("_Side", definition.side);
            material.SetTexture("_Body", definition.body ? definition.body : definition.face);
            material.SetTexture("_Growth", definition.growth ? definition.growth : Texture2D.blackTexture);
            material.SetTexture("_MaterialMap", materialMap);
            material.SetTexture("_GroundTiles", groundTiles);
            material.SetColor("_LipTint", definition.lipTint);
            material.SetColor("_OutlineTint", definition.outlineTint);
            var outlines = new Material(shadowMaterial);
            outlines.SetColor("_OutlineTint", definition.outlineTint);
            _owned.Add(mesh);
            _owned.Add(materialMap);
            _owned.Add(material);
            _owned.Add(outlines);
            var cliffs = Create("Cliffs", mesh, material, null);
            cliffs.GetComponent<MeshRenderer>().sharedMaterials = new[] { material, outlines };
            return curves;
        }

        /// <summary>
        /// Cliff collision along the cliff meshes' outlines (proof of concept), in place of <see cref="CreateCliffCollision"/>
        /// and <see cref="CreateLedges"/>: drops of one level become one-way ledges, solid from the lower ground, taller
        /// drops solid walls, and the map's border stays solid. Collision runs along each wall's foot, so a leaning wall
        /// keeps characters off the rock it shows on the lower ground. Only the top outline of stacked drops collides, and
        /// a ladder's face stays open. Beside a ramp, a wall collides where it drops more than half a level.
        /// </summary>
        /// <returns>The ledges, which a jump passes over.</returns>
        public List<Collider2D> CreateCurveCollision(IReadOnlyList<CliffCurve> curves, TerrainHeightField heights,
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
                var feet = CliffMeshBuilder.Feet(curve, definition);
                List<Vector2> run = null;
                var runKind = -1;
                for (var i = 0; i < segments; i++)
                {
                    Vector2 a = curve.Points[i] * texel, b = curve.Points[(i + 1) % count] * texel;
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
                        run = kind < 0 ? null : new List<Vector2> { feet[i] };
                        if (run != null) runs.Add((kind, run));
                        runKind = kind;
                    }

                    run?.Add(feet[(i + 1) % count]);
                }
            }

            foreach (var (kind, points) in runs)
                if (kind == 4) solid.AddComponent<EdgeCollider2D>().points = points.ToArray();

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
                    var edge = holder.AddComponent<EdgeCollider2D>();
                    edge.points = points.ToArray();
                    edge.usedByEffector = true;
                    ledges.Add(edge);
                }

                var effector = holder.AddComponent<PlatformEffector2D>();
                effector.useOneWay = true;
                effector.surfaceArc = 180;
                effector.rotationalOffset = turns[i];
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

        /// <summary>
        /// Collision along every cliff taller than one level and around the map. Cliffs one level high get one-way
        /// ledges instead (<see cref="CreateLedges"/>), so a character may drop down them.
        /// </summary>
        public void CreateCliffCollision(TerrainHeightField heights)
        {
            var collision = new GameObject("Cliff collision");
            collision.transform.SetParent(_parent, false);
            collision.transform.position = Origin;
            AddEdges(collision, heights, static (a, b) =>
                float.IsNegativeInfinity(a) != float.IsNegativeInfinity(b) || Mathf.Abs(a - b) > OneLevel);
        }

        /// <summary>
        /// One-way walls along every cliff one level high: solid from the lower ground, so nothing walks or slides into
        /// the face, open from the higher ground, so a character still drops down. They follow the smoothed outlines in
        /// steps of one collision cell and leave a ladder's face open. Each group holds the edges whose high side lies
        /// one way, with a <see cref="PlatformEffector2D"/> whose solid side faces the low ground.
        /// </summary>
        /// <returns>The edge colliders, which a jump passes over.</returns>
        public List<Collider2D> CreateLedges(TerrainHeightField heights)
        {
            const int cellsPerTile = TerrainHeightField.TexelsPerTile / CollisionCell;
            int width = heights.Width / CollisionCell, height = heights.Height / CollisionCell;
            float HeightAt(int x, int y) =>
                heights.Heights[(y * CollisionCell + CollisionCell / 2) * heights.Width + x * CollisionCell + CollisionCell / 2];
            bool Ledge(float high, float low) => high - low > 0.5f && high - low <= OneLevel;
            var ladderFaces = new HashSet<Vector2Int>();
            foreach (var foot in _maps.Ladders)
                for (var x = 0; x < cellsPerTile; x++)
                    ladderFaces.Add(new Vector2Int(foot.x * cellsPerTile + x, (foot.y + 1) * cellsPerTile));

            // By the side the high ground lies on: north, south, east, west.
            var groups = new[] { new List<(Vector2Int, Vector2Int)>(), new List<(Vector2Int, Vector2Int)>(),
                new List<(Vector2Int, Vector2Int)>(), new List<(Vector2Int, Vector2Int)>() };
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                if (x > 0)
                {
                    float west = HeightAt(x - 1, y), east = HeightAt(x, y);
                    var edge = (new Vector2Int(x, y), new Vector2Int(x, y + 1));
                    if (Ledge(east, west)) groups[2].Add(edge);
                    else if (Ledge(west, east)) groups[3].Add(edge);
                }

                if (y > 0 && !ladderFaces.Contains(new Vector2Int(x, y)))
                {
                    float south = HeightAt(x, y - 1), north = HeightAt(x, y);
                    var edge = (new Vector2Int(x, y), new Vector2Int(x + 1, y));
                    if (Ledge(north, south)) groups[0].Add(edge);
                    else if (Ledge(south, north)) groups[1].Add(edge);
                }
            }

            // The effector's solid side, turned from up, towards the low ground.
            var names = new[] { "north", "south", "east", "west" };
            var turns = new[] { 180f, 0f, 90f, -90f };
            var ledges = new List<Collider2D>();
            for (var i = 0; i < groups.Length; i++)
            {
                var holder = new GameObject($"Ledges (high to the {names[i]})");
                holder.transform.SetParent(_parent, false);
                holder.transform.position = Origin;
                foreach (var edge in AddPolylines(holder, groups[i]))
                {
                    edge.usedByEffector = true;
                    ledges.Add(edge);
                }
                var effector = holder.AddComponent<PlatformEffector2D>();
                effector.useOneWay = true;
                effector.surfaceArc = 180;
                effector.rotationalOffset = turns[i];
            }

            return ledges;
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
        public void CreateSea(TerrainHeightField heights, WaterProfile profile, Material oceanMaterial, Vector2 swellDirection)
        {
            profile.Validate();
            if (profile.material.shader.name != WaterProfile.OceanShaderName)
                throw new ArgumentException($"The sea needs an ocean water profile, not '{profile.name}'.", nameof(profile));
            if (profile.oceanBeachSlopePixels > SeaShoreRange)
                throw new ArgumentException(
                    $"Water profile '{profile.name}' reaches further from the shore than the sea's {SeaShoreRange} pixels.", nameof(profile));

            var distances = ShoreDistances.CreateTexture(heights, SeaShoreRange);
            var mesh = new Mesh { name = "Sea" };
            float width = _maps.Width, height = _maps.Height, z = -SeaLevel;
            mesh.SetVertices(new[] { new Vector3(0, 0, z), new Vector3(0, height, z), new Vector3(width, height, z), new Vector3(width, 0, z) });
            mesh.SetTriangles(new[] { 0, 1, 2, 0, 2, 3 }, 0);
            mesh.RecalculateBounds();
            _owned.Add(distances);
            _owned.Add(mesh);

            var properties = new MaterialPropertyBlock();
            profile.Apply(properties, LowResCamera.PixelsPerUnit);
            if (swellDirection != Vector2.zero) profile.ApplySwellDirection(properties, swellDirection);
            properties.SetTexture("_ShoreDistances", distances);
            properties.SetFloat("_ShoreRange", SeaShoreRange);
            Create("Sea", mesh, oceanMaterial, properties);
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
        /// A ladder sprite (pivot at its bottom centre, one level tall) leaning on the face above each ladder's foot,
        /// just in front of it.
        /// </summary>
        public void CreateLadders(IGroundHeight ground, Sprite ladder, Material spriteMaterial)
        {
            foreach (var foot in _maps.Ladders)
            {
                var root = new GameObject("Ladder");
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
            var properties = new MaterialPropertyBlock();
            foreach (var tile in tiles)
            {
                var foot = Origin + tile + new Vector2(0.5f, 0.5f);
                var root = new GameObject("Tree");
                root.transform.SetParent(_parent, false);
                root.transform.position = foot;
                // A tree blocks its whole tile.
                root.AddComponent<BoxCollider2D>().size = Vector2.one;
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                var renderer = visual.GetComponent<SpriteRenderer>();
                renderer.sprite = sprite;
                visual.GetComponent<UprightSprite>().Bind(ground, hybridMaterial, Origin);
                renderer.GetPropertyBlock(properties);
                var baseHeight = ground.GroundHeight(tile + new Vector2(0.5f, 0.5f));
                properties.SetVector("_ProxyCenter", new Vector4(foot.x, foot.y, baseHeight + proxy.canopyCenter));
                properties.SetVector("_ProxyRadii", new Vector4(proxy.canopyRadius, proxy.canopyHalfHeight));
                renderer.SetPropertyBlock(properties);
            }
        }

        public void CreateDecorations(IEnumerable<(Sprite Sprite, Vector2 GroundPoint)> decorations, IGroundHeight ground,
            Material spriteMaterial)
        {
            foreach (var (sprite, groundPoint) in decorations)
            {
                var root = new GameObject(sprite.name);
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
                var root = new GameObject(name);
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
            var properties = new MaterialPropertyBlock();
            properties.SetTexture("_MainTex", texture);
            var house = Create("House", mesh, houseMaterial, properties);
            var footprint = spec.Footprint;
            var collider = house.AddComponent<BoxCollider2D>();
            collider.offset = footprint.center;
            collider.size = footprint.size;
        }

        /// <summary>Levels a house footprint and a one-tile margin to the level under its center.</summary>
        public static int FlattenHouseGround(WorldMaps maps, HouseSpec spec)
        {
            spec.Validate();
            var footprint = spec.Footprint;
            var level = maps.LevelAt(footprint.x + footprint.width / 2, footprint.y + footprint.height / 2);
            for (var y = footprint.yMin - 1; y <= footprint.yMax; y++)
            for (var x = footprint.xMin - 1; x <= footprint.xMax; x++)
            {
                if (x < 0 || y < 0 || x >= maps.Width || y >= maps.Height)
                    throw new InvalidOperationException("The house must stand inside the world with a margin.");
                maps.Levels[maps.Index(x, y)] = level;
            }

            return level;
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

                var collider = holder.AddComponent<EdgeCollider2D>();
                collider.points = points.ToArray();
                colliders.Add(collider);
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

        private GameObject Create(string name, Mesh mesh, Material material, MaterialPropertyBlock properties)
        {
            var created = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            created.transform.SetParent(_parent, false);
            created.transform.position = Origin;
            created.GetComponent<MeshFilter>().sharedMesh = mesh;
            var renderer = created.GetComponent<MeshRenderer>();
            renderer.sharedMaterial = material;
            if (properties != null) renderer.SetPropertyBlock(properties);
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
