using System;
using System.Collections.Generic;
using System.Linq;
using Character;
using Core.Events;
using Core.Location;
using Core.Spawning;
using Core.Tile;
using Core.Tile.Vulcanus;
using Core.Tile.Water;
using UnityEngine;
using UnityEngine.Serialization;
using VContainer;

namespace Core.World
{
    /// <summary>
    /// A location whose world is generated at runtime and drawn as pixel-art 3D terrain. It generates its maps when the scene
    /// wakes, before the level manager enters the location, so <see cref="MapManager"/> reads them as the location's tiles.
    /// The scenery sits half a tile below the logical cells (<see cref="MapManager.TileVisualOffset"/>), the same
    /// convention imported maps follow, so movement, navigation and interaction rules stay the same.
    /// Every character in it moves by the terrain movement rules (<see cref="TerrainMovement"/>), with their dust, poses
    /// and sounds (<see cref="MovementEffects"/>), and the low-res camera follows the main character
    /// (<see cref="CameraFollow"/>).
    /// </summary>
    public sealed class GeneratedLocation : MonoBehaviour, IEventListener<MainCharacterChangedEvent>,
        IEventListener<CharacterLocationEvent>
    {
        [Inject] private WorldMapGenerator _generator;
        [Inject] private CharacterManager _characters;

        [Tooltip("Namespaced map ID other systems (routines, Lua) see for this location.")]
        [SerializeField] private string mapId = "base:generated_world";
        [SerializeField] private LowResCamera pixelCamera;

        [Tooltip("Replace the generated world with the hand-made slope showcase, without trees.")]
        [SerializeField] private bool slopeShowcase;

        [Tooltip("Dry terrain and navigation anchors painted in Vulcanus. The scene's house stands on the authored terrace.")]
        [SerializeField] private VulcanusImportedMap authoredTerrain;

        [Header("Baked island")]
        [Tooltip("Build the world from this island baked in Vulcanus (its imported map) instead of generating one, without " +
                 "the house. Its placed objects must all be the tree below. The player starts at its landing.")]
        [SerializeField] private VulcanusImportedMap island;

        [Tooltip("The ground material each imported terrain type is drawn with.")]
        [SerializeField] private IslandGround[] islandGround = Array.Empty<IslandGround>();

        [Tooltip("Ocean water profile the island's sea is drawn with, such as Ocean_1.")]
        [SerializeField] private WaterProfile seaProfile;
        [Tooltip("The island's ponds' water, a World/Pond material: still water in the look of the sea, timed by the sea profile.")]
        [SerializeField] private Material pondMaterial;

        [Tooltip("Material with the World/Ocean shader.")]
        [SerializeField] private Material oceanMaterial;

        [Tooltip("Debug: show the terrain as 3D blocks in the Scene view, in place of the flat land there; the game view " +
                 "is unchanged. Takes effect when the location starts.")]
        [SerializeField] private bool terrainPreview;

        [Tooltip("Material the terrain preview is drawn with (World/TerrainPreview).")]
        [SerializeField] private Material terrainPreviewMaterial;

        [SerializeField] private WorldGenerationSettings generation = new()
        {
            seed = 1, width = 96, height = 96, levels = 4, hillSize = 28,
            pathCellSize = 14, pathWidth = 0.08f, patchSize = 6, patchAmount = 0.05f, minimumPlateau = 40, rampSpacing = 10, rampWidth = 3, northRise = 1.5f,
        };

        [Header("Terrain")]
        [Tooltip("Material with the World/Land shader.")]
        [SerializeField] private Material landMaterial;
        [Tooltip("The terrain definitions the ground is painted with, one for each ground material.")]
        [SerializeField] private TerrainPalette terrainPalette;

        [Header("Cliffs")]
        [Tooltip("How the cliffs, drawn as meshes along the terrain's smoothed outlines, look.")]
        [FormerlySerializedAs("meshCliffs")]
        [SerializeField] private CliffDefinition cliff;
        [Tooltip("Material with the World/Cliff shader.")]
        [SerializeField] private Material cliffMaterial;
        [Tooltip("Material with the World/Cliff Shadow shader.")]
        [SerializeField] private Material cliffShadowMaterial;

        [Header("Look")]
        [SerializeField] private Vector2 shadowPerLevel = new(0f, 0.3f);
        [SerializeField] private Color awayTint = new(0.72f, 0.72f, 0.9f);
        [SerializeField] private Color shadowTint = new(0.52f, 0.55f, 0.8f);
        [Tooltip("Material with the World/Sprite shader, used for characters.")]
        [SerializeField] private Material spriteMaterial;

        [Tooltip("Ladder sprite, one level tall, pivoted at its bottom centre.")]
        [SerializeField] private Sprite ladderSprite;

        [Tooltip("Drop shadows shown under a character in the air, pivoted at their centre, from close to the ground to high up.")]
        [SerializeField] private Sprite[] airShadows;

        [Tooltip("Translucent sprite material the air shadow and dust are drawn with.")]
        [SerializeField] private Material shadowMaterial;

        [Header("Movement effects")]
        [SerializeField] private MovementEffectSettings effects = new();

        [Header("Trees")]
        [SerializeField] private Material hybridMaterial;
        [SerializeField] private VulcanusObjectAsset tree;
        [SerializeField] private Vector2Int treeGroundPixel = new(16, 16);
        [SerializeField] private TreeProxy treeProxy = new()
        {
            trunkRadius = 0.15f, trunkHeight = 1, canopyRadius = 0.75f, canopyCenter = 2.9f, canopyHalfHeight = 2.15f,
        };
        [SerializeField, Min(0)] private int treeCount = 30;

        [Header("House")]
        [SerializeField] private Texture2D houseKit;
        [SerializeField] private Material houseMaterial;
        [SerializeField] private HouseSpec house = new()
        {
            origin = new Vector2Int(45, 50), width = 6, depth = 5, wallRows = 3, doorColumn = 3, windowColumns = new[] { 1, 4 },
        };

        public WorldMaps Maps { get; private set; }
        public GroundMaterialMap Materials { get; private set; }
        public TerrainHeightField Heights { get; private set; }

        private TerrainGround _ground;
        private GroundCanvas _groundCanvas;

        /// <summary>Whether ground of a material can be tilled into farmland.</summary>
        internal bool IsFarmable(GroundMaterial material) => terrainPalette.IsFarmable(material);

        /// <summary>The island's freshwater pond tiles.</summary>
        private readonly HashSet<Vector2Int> _freshwater = new();

        /// <summary>The island's road tiles with their material, which they take for gameplay over the ground's.</summary>
        private IReadOnlyDictionary<Vector2Int, GroundMaterial> _roadTiles = new Dictionary<Vector2Int, GroundMaterial>();

        /// <summary>The material a tile takes for gameplay: its road's where a road mostly covers it, else its ground's.</summary>
        internal GroundMaterial TileMaterial(Vector2Int tile) =>
            _roadTiles.TryGetValue(tile, out var road) ? road : Materials.MainAt(tile.x, tile.y);

        /// <summary>Whether a tile is freshwater, which refills a watering can.</summary>
        internal bool IsFreshwater(Vector2Int tile) => _freshwater.Contains(tile);

        /// <summary>Shows a tile of the location as untilled, tilled or watered farmland.</summary>
        internal void ShowFarmland(Vector2Int tile, bool tilled, bool watered) => _groundCanvas.SetFarmland(tile, tilled, watered);
        private List<Collider2D> _ledges;

        private WorldLook _look;
        private Scenery _scenery;
        private Sprite _footprint;
        /// <summary>The characters in the location, with the terrain movement and effects it gave them.</summary>
        private readonly Dictionary<GameCharacter, (TerrainMovement Movement, MovementEffects Effects)> _bound = new();
        private CameraFollow _follow;

        /// <summary>The island baked in Vulcanus the location plays, if any.</summary>
        internal VulcanusImportedMap Island => island;

        /// <summary>
        /// For play tests: a world laid out in code, which a location waking while it is set plays instead of its island
        /// or generated world, without a sea or house. The test sets it before entering Play Mode and clears it after.
        /// </summary>
        internal static TestCourse Course { get; set; }

        /// <summary>A world laid out in code for play tests (<see cref="Course"/>): its maps, its trees and where the player starts.</summary>
        internal sealed class TestCourse
        {
            public WorldMaps Maps;
            public GroundMaterialMap Materials;
            public IReadOnlyList<Vector2Int> Trees = Array.Empty<Vector2Int>();
            public Vector2 Spawn;
        }

        /// <summary>The camera the location is shown through.</summary>
        internal LowResCamera PixelCamera => pixelCamera;

        private void Awake()
        {
            Validate();
            effects.Validate();
            if (authoredTerrain && (island || slopeShowcase))
                throw new InvalidOperationException("Choose one terrain source: Authored Terrain, Island, or Slope Showcase.");

            var treeTiles = new List<Vector2Int>();
            var blocked = new List<Vector2Int>();
            var houseLevel = 0;
            BakedIsland baked = null;
            AuthoredTerrain authored = null;
            Vector2? spawnPosition;
            var course = Course;
            if (course != null)
            {
                Maps = course.Maps;
                Materials = course.Materials;
                treeTiles.AddRange(course.Trees);
                blocked.AddRange(course.Trees);
                spawnPosition = course.Spawn;
            }
            else if (island)
            {
                if (!seaProfile || !oceanMaterial)
                    throw new InvalidOperationException("The generated location needs a sea profile and ocean material for its island.");
                baked = new BakedIsland(island, islandGround, tree.ObjectId);
                Maps = baked.Maps;
                Materials = baked.Materials;
                treeTiles.AddRange(baked.Trees);
                blocked.AddRange(baked.Water);
                blocked.AddRange(baked.Trees);
                _freshwater.UnionWith(baked.Freshwater);
                _roadTiles = baked.RoadTiles;
                // Characters stand about a tile below their root, so the root goes on the landing's north edge.
                spawnPosition = baked.Landing + new Vector2(0.5f, 1);
            }
            else if (authoredTerrain)
            {
                authored = new AuthoredTerrain(authoredTerrain, islandGround, house.Footprint);
                Maps = authored.Maps;
                Materials = authored.Materials;
                houseLevel = authored.HouseLevel;
                foreach (var tile in house.Footprint.allPositionsWithin) blocked.Add(tile);
                spawnPosition = null; // LevelManager uses the imported debug spawn anchor.
            }
            else
            {
                Maps = slopeShowcase ? SlopeShowcase.CreateMaps(generation.width, generation.height) : _generator.Generate(generation);
                houseLevel = Scenery.FlattenHouseGround(Maps, house);
                var footprint = house.Footprint;
                var keepFlat = new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, footprint.height + 2);
                if (!slopeShowcase) _generator.AddLadders(Maps, generation, keepFlat);
                var northRamps = slopeShowcase ? new List<RectInt>() : _generator.AddRamps(Maps, generation, keepFlat);
                if (!slopeShowcase) treeTiles = PickTreeTiles();
                Materials = slopeShowcase ? SlopeShowcase.CreateMaterials(Maps) : _generator.GenerateMaterials(Maps, generation);
                // A cobbled yard along the front of the house, and every second north ramp paved into stairs with a tile of
                // paving before and after it.
                Materials.FillTiles(new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, 1), GroundMaterial.Cobblestone);
                for (var i = 0; i < northRamps.Count; i += 2)
                {
                    var ramp = northRamps[i];
                    Materials.FillTiles(new RectInt(ramp.x, ramp.y - 1, ramp.width, ramp.height + 2), GroundMaterial.Cobblestone);
                }

                foreach (var tile in footprint.allPositionsWithin) blocked.Add(tile);
                blocked.AddRange(treeTiles);
                // Spawn in front of the house door. Characters stand about a tile below their root (their feet and
                // collider), so the root goes on the house's front edge and the feet on the levelled margin, clear of the
                // house collider.
                spawnPosition = new Vector2(house.origin.x + house.doorColumn + 0.5f, house.origin.y);
            }

            var origin = MapManager.TileVisualOffset;
            _look = new WorldLook(Maps, CreateOccluders(Maps, treeTiles, houseLevel), shadowPerLevel, awayTint, shadowTint, origin);
            _scenery = new Scenery(Maps, origin, transform);
            _footprint = _scenery.CreateFootprintSprite();
            Heights = CreateHeights(Maps, baked != null);
            var (land, cliffCurves) = BuildScenery(_scenery, Maps, Heights, Materials, baked, treeTiles, houseLevel);
            if (terrainPreview)
            {
                var preview = new GameObject("Terrain preview", typeof(TerrainPreview));
                preview.transform.SetParent(transform, false);
                preview.transform.position = origin;
                preview.GetComponent<TerrainPreview>().Show(Heights, Materials, terrainPreviewMaterial, land, pixelCamera);
            }
            _ledges = _scenery.CreateCliffCollision(cliffCurves, Heights, cliff);
            // Nothing drops or jumps onto land it could not walk away from, such as a pocket a tree closes off.
            _scenery.CreateEnclosure(WalkableArea.Find(Maps, blocked), blocked);
            if (baked != null) _scenery.CreateShoreCollision(Heights);
            _ground = new TerrainGround(Heights, Maps.Ladders, CliffMeshBuilder.Aprons(cliffCurves, Heights, cliff));
            // Objects on the ground, such as forage, crops and drops, stand upright on the terrain (GroundObject), and the
            // pointer finds the ground it points at.
            GroundSurface.Current = new GroundSurface(Heights, spriteMaterial, origin, pixelCamera);

            // The identity other systems look up for the current map; its tiles come from the maps above.
            var map = gameObject.AddComponent<VulcanusImportedMap>();
            map.Configure(authoredTerrain ? authoredTerrain.MapId : mapId,
                authoredTerrain ? authoredTerrain.MapName : mapId, Maps.Width, Maps.Height, LowResCamera.PixelsPerUnit);
            map.SetNavigationCostGrid(BuildNavigationGrid(Maps, blocked));
            // The island's authored entities, such as forage spots, are spawned like an imported map's.
            if (baked != null) map.SetPersistentEntities(island.PersistentEntities.ToArray());
            if (authoredTerrain)
            {
                map.SetPersistentEntities(authoredTerrain.PersistentEntities.ToArray());
                foreach (var source in authored.Anchors)
                {
                    var anchor = new GameObject(source.name, typeof(VulcanusMapAnchor));
                    anchor.transform.SetParent(transform, false);
                    anchor.transform.localPosition = authoredTerrain.transform.InverseTransformPoint(source.transform.position);
                    anchor.GetComponent<VulcanusMapAnchor>().Configure(source.AnchorId, source.AnchorName,
                        source.FacingDirection, source.Tags);
                }
            }
            // Farmland and overlay tilemaps are created by the map manager under this grid.
            new GameObject("Grid", typeof(Grid)).transform.SetParent(transform, false);

            if (spawnPosition is { } position)
            {
                var spawn = new GameObject("Spawn point", typeof(SpawnPoint));
                spawn.transform.SetParent(transform, false);
                spawn.transform.position = position;
            }

            // The camera looks at the middle of the map until it has a character to follow.
            _follow = pixelCamera.GetComponent<CameraFollow>();
            if (!_follow) throw new InvalidOperationException("The generated location's camera needs a camera follow.");
            pixelCamera.Focus = new Vector2(Maps.Width, Maps.Height) * 0.5f;
        }

        private void Validate()
        {
            if (string.IsNullOrWhiteSpace(mapId) || !pixelCamera || !landMaterial || !terrainPalette || !cliff || !cliffMaterial
                || !cliffShadowMaterial || !spriteMaterial
                || !hybridMaterial || !tree || !houseKit || !houseMaterial || !ladderSprite || airShadows == null || airShadows.Length == 0 || !shadowMaterial)
                throw new InvalidOperationException("The generated location needs its map ID, camera, terrain palette, cliff definition, materials, tree, house kit, ladder and air shadow.");
        }

        /// <summary>The terrain's height field; on an island, sand slopes on from the beach under the shallow water.</summary>
        private TerrainHeightField CreateHeights(WorldMaps maps, bool sea)
        {
            var heights = new TerrainHeightField(maps, generation.seed);
            // Sand slopes on from the beach under the island's shallow water, as far as the sea fades in over it.
            if (sea) heights.RaiseShelf(ShoreDistances.Measure(heights, Scenery.SeaShoreRange), seaProfile.oceanBeachSlopePixels, 1);
            return heights;
        }

        /// <summary>The trees' and the house's stand-ins for casting shadows.</summary>
        private OccluderField CreateOccluders(WorldMaps maps, IEnumerable<Vector2Int> treeTiles, int houseLevel)
        {
            var occluders = new OccluderField(maps);
            foreach (var tile in treeTiles) occluders.AddTree(tile + new Vector2(0.5f, 0.5f), treeProxy);
            if (!island && Course == null) occluders.AddHouse(house, houseLevel);
            return occluders;
        }

        /// <summary>
        /// Everything drawn: the land, the cliffs, the island's sea and ponds, ladders,
        /// trees, the island's decorations and placeholders, or the house. The location and the editor's island preview
        /// both build it, so the preview shows what the game does.
        /// </summary>
        /// <returns>The land, and the cliff outlines.</returns>
        private (GameObject Land, List<CliffCurve> CliffCurves) BuildScenery(Scenery scenery, WorldMaps maps, TerrainHeightField heights,
            GroundMaterialMap materials, BakedIsland baked, IReadOnlyList<Vector2Int> treeTiles, int houseLevel)
        {
            _groundCanvas = new GroundCanvas(materials, maps, heights, terrainPalette, generation.seed,
                baked?.Roads ?? Array.Empty<GroundRoad>(), baked?.PondWater);
            var land = scenery.CreateLand(heights, materials, _groundCanvas, landMaterial, baked != null ? Scenery.SeaLevel : null);
            // On an island the beach meets the sea without a cliff, so cliffs start at the drops onto the beach.
            var cliffCurves = scenery.CreateCliffs(land, heights, cliff, cliffMaterial, cliffShadowMaterial, baked != null ? 2 : 1);
            if (baked != null)
            {
                scenery.CreateSea(heights, seaProfile, oceanMaterial, island.SwellDirection);
                if (island.DrawnWater.Count > 0 && !pondMaterial)
                    throw new InvalidOperationException($"Island '{island.MapId}' has ponds; the generated location needs a pond material.");
                scenery.CreatePonds(island.DrawnWater, baked.PondWater, baked.PondCount, pondMaterial, seaProfile);
            }
            // Ladders stand on the terrain at the foot of their face; only characters climb the raised ground.
            scenery.CreateLadders(heights, ladderSprite, spriteMaterial);
            scenery.CreateTrees(treeTiles, heights, tree, treeGroundPixel, treeProxy, hybridMaterial);
            if (baked != null)
            {
                scenery.CreateDecorations(baked.Decorations, heights, spriteMaterial);
                scenery.CreatePlaceholders(baked.Placeholders, heights);
            }
            if (!island && Course == null) scenery.CreateHouse(house, houseLevel, houseKit, houseMaterial);
            return (land, cliffCurves);
        }

        /// <summary>
        /// Builds the island's scenery under <paramref name="parent"/> outside play mode, for the editor's island preview:
        /// what the location draws, without collision, characters or spawned objects.
        /// </summary>
        /// <param name="centre">The middle of the island, where the preview starts looking.</param>
        /// <returns>What to dispose when the preview goes: the scenery's assets and the shader globals' textures.</returns>
        internal IDisposable BuildIslandPreview(Transform parent, out Vector2 centre)
        {
            Validate();
            if (!island) throw new InvalidOperationException("The island preview shows the location's Island; set one.");
            if (!seaProfile || !oceanMaterial)
                throw new InvalidOperationException("The generated location needs a sea profile and ocean material for its island.");
            var baked = new BakedIsland(island, islandGround, tree.ObjectId);
            var origin = MapManager.TileVisualOffset;
            var look = new WorldLook(baked.Maps, CreateOccluders(baked.Maps, baked.Trees, 0), shadowPerLevel, awayTint, shadowTint, origin);
            var scenery = new Scenery(baked.Maps, origin, parent);
            BuildScenery(scenery, baked.Maps, CreateHeights(baked.Maps, true), baked.Materials, baked, baked.Trees, 0);
            centre = origin + new Vector2(baked.Maps.Width, baked.Maps.Height) * 0.5f;
            return new PreviewParts(look, scenery);
        }

        private sealed class PreviewParts : IDisposable
        {
            private readonly WorldLook _look;
            private readonly Scenery _scenery;

            public PreviewParts(WorldLook look, Scenery scenery)
            {
                _look = look;
                _scenery = scenery;
            }

            public void Dispose()
            {
                _scenery.Dispose();
                _look.Dispose();
            }
        }

        private void OnEnable()
        {
            this.Subscribe<MainCharacterChangedEvent>();
            this.Subscribe<CharacterLocationEvent>();
        }

        private void OnDisable()
        {
            this.Unsubscribe<MainCharacterChangedEvent>();
            this.Unsubscribe<CharacterLocationEvent>();
        }

        private void Start()
        {
            if (_characters.MainCharacter) Follow(_characters.MainCharacter);

            // The low-res camera's display covers the whole screen, so the main camera draws nothing here. It stays enabled,
            // as the pointer, prompts and dialogue read Camera.main.
            _mainCamera = UnityEngine.Camera.main;
            if (!_mainCamera) throw new InvalidOperationException("The generated location needs a camera tagged MainCamera.");
            _mainCameraMask = _mainCamera.cullingMask;
            _mainCamera.cullingMask = 0;
        }

        private UnityEngine.Camera _mainCamera;
        private int _mainCameraMask;

        private void OnDestroy()
        {
            // The main camera outlives the location, except when the game quits.
            if (_mainCamera) _mainCamera.cullingMask = _mainCameraMask;
            // Characters that outlive the location, such as the main character, get their own movement back.
            foreach (var (movement, characterEffects) in _bound.Values)
            {
                if (characterEffects) Destroy(characterEffects);
                if (movement) Destroy(movement);
            }
            _bound.Clear();
            _look?.Dispose();
            _scenery?.Dispose();
            GroundSurface.Current = null;
        }

        public void OnEvent(MainCharacterChangedEvent e)
        {
            if (e.MainCharacter) Follow(e.MainCharacter);
        }

        public void OnEvent(CharacterLocationEvent e)
        {
            if (e.Entered) Bind(e.Character);
            else Unbind(e.Character);
        }

        /// <summary>The camera follows the main character, which gets terrain movement now if it has not entered yet.</summary>
        private void Follow(GameCharacter character) => _follow.Follow(Bind(character).Movement);

        /// <summary>Gives a character terrain movement and its effects, unless it has them already.</summary>
        private (TerrainMovement Movement, MovementEffects Effects) Bind(GameCharacter character)
        {
            if (_bound.TryGetValue(character, out var bound)) return bound;
            var movement = character.gameObject.AddComponent<TerrainMovement>();
            movement.Bind(_ground, Heights, _ledges, spriteMaterial, airShadows, shadowMaterial);
            var characterEffects = character.gameObject.AddComponent<MovementEffects>();
            characterEffects.Bind(effects, Materials, _ground, shadowMaterial, transform, _footprint);
            return _bound[character] = (movement, characterEffects);
        }

        /// <summary>Takes the terrain movement and effects off a character leaving the location.</summary>
        private void Unbind(GameCharacter character)
        {
            if (!_bound.Remove(character, out var bound)) return;
            Destroy(bound.Effects);
            Destroy(bound.Movement);
        }

        /// <summary>
        /// The grid routes are planned on, one cell per map tile: every tile costs the default, and the given tiles (the
        /// house and trees, or the island's water) are blocked. Cliffs lie between tiles, so instead of blocking cells they
        /// limit the steps between them (<see cref="WorldMaps.CanStep"/>).
        /// </summary>
        internal static NavigationCostGrid BuildNavigationGrid(WorldMaps maps, IEnumerable<Vector2Int> blockedTiles)
        {
            var costs = new byte[maps.Width * maps.Height];
            Array.Fill(costs, (byte)NavigationCostGrid.DefaultCost);
            var blocked = new bool[maps.Width * maps.Height];
            foreach (var tile in blockedTiles) blocked[maps.Index(tile.x, tile.y)] = true;
            return new NavigationCostGrid(maps.Width, maps.Height, costs, blocked, maps.CanStep);
        }

        /// <summary>Tiles for trees around the center, off the house and its margin.</summary>
        private List<Vector2Int> PickTreeTiles()
        {
            var random = new System.Random(generation.seed);
            var footprint = house.Footprint;
            var reserved = new RectInt(footprint.x - 1, footprint.y - 2, footprint.width + 2, footprint.height + 3);
            var used = new HashSet<Vector2Int>();
            var tiles = new List<Vector2Int>();
            var center = new Vector2(Maps.Width, Maps.Height) * 0.5f;
            for (var i = 0; i < treeCount; i++)
            {
                var tile = Vector2Int.FloorToInt(center + new Vector2(random.Next(-20, 21), random.Next(-12, 13)));
                if (tile.x < 0 || tile.y < 0 || tile.x >= Maps.Width || tile.y >= Maps.Height || reserved.Contains(tile)
                    || Maps.SlopeAt(tile.x, tile.y) != TileSlope.Flat || !used.Add(tile))
                    continue;
                tiles.Add(tile);
            }

            return tiles;
        }
    }
}
