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
    /// Composes the terrain, scenery and runtime map with the systems that use them.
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

        private WorldLook _look;
        private Scenery _scenery;
        private GroundCanvas _groundCanvas;
        private TerrainGround _ground;
        private IReadOnlyList<Collider2D> _ledges;
        private Sprite _footprint;
        private CameraFollow _follow;
        private readonly Dictionary<GameCharacter, MovementEffects> _characterEffects = new();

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

            WorldMaps maps;
            GroundMaterialMap materials;
            IReadOnlyList<Vector2Int> treeTiles;
            var blocked = new List<Vector2Int>();
            var houseLevel = 0;
            BakedIsland baked = null;
            AuthoredTerrain authored = null;
            Vector2? spawnPosition;
            var course = Course;
            if (course != null)
            {
                maps = course.Maps;
                materials = course.Materials;
                treeTiles = course.Trees;
                blocked.AddRange(course.Trees);
                spawnPosition = course.Spawn;
            }
            else if (island)
            {
                if (!seaProfile || !oceanMaterial)
                    throw new InvalidOperationException("The generated location needs a sea profile and ocean material for its island.");
                baked = new BakedIsland(island, islandGround, tree.ObjectId);
                maps = baked.Maps;
                materials = baked.Materials;
                treeTiles = baked.Trees;
                blocked.AddRange(baked.Water);
                blocked.AddRange(baked.Trees);
                // Characters stand about a tile below their root, so the root goes on the landing's north edge.
                spawnPosition = baked.Landing + new Vector2(0.5f, 1);
            }
            else if (authoredTerrain)
            {
                authored = new AuthoredTerrain(authoredTerrain, islandGround, house.Footprint);
                maps = authored.Maps;
                materials = authored.Materials;
                treeTiles = Array.Empty<Vector2Int>();
                houseLevel = authored.HouseLevel;
                foreach (var tile in house.Footprint.allPositionsWithin) blocked.Add(tile);
                spawnPosition = null; // LevelManager uses the imported debug spawn anchor.
            }
            else
            {
                maps = _generator.GenerateHouseTerrain(generation, house, treeCount, slopeShowcase,
                    out materials, out treeTiles, out houseLevel);
                foreach (var tile in house.Footprint.allPositionsWithin) blocked.Add(tile);
                blocked.AddRange(treeTiles);
                // Spawn in front of the house door. Characters stand about a tile below their root (their feet and
                // collider), so the root goes on the house's front edge and the feet on the levelled margin, clear of the
                // house collider.
                spawnPosition = new Vector2(house.origin.x + house.doorColumn + 0.5f, house.origin.y);
            }

            var origin = MapManager.TileVisualOffset;
            _look = new WorldLook(maps, CreateOccluders(maps, treeTiles, houseLevel), shadowPerLevel, awayTint, shadowTint, origin);
            _scenery = new Scenery(maps, origin, transform);
            _footprint = _scenery.CreateFootprintSprite();
            var heights = CreateHeights(maps, baked != null);
            _groundCanvas = BuildScenery(_scenery, maps, heights, materials, baked, treeTiles, houseLevel,
                out var cliffCurves);
            _ledges = _scenery.CreateCliffCollision(cliffCurves, heights, cliff);
            // Nothing drops or jumps onto land it could not walk away from, such as a pocket a tree closes off.
            _scenery.CreateEnclosure(WalkableArea.Find(maps, blocked), blocked);
            if (baked != null) _scenery.CreateShoreCollision(heights);
            _ground = new TerrainGround(heights, maps.Ladders, CliffMeshBuilder.Aprons(cliffCurves, heights, cliff));
            // Objects on the ground, such as forage, crops and drops, stand upright on the terrain (GroundObject), and the
            // pointer finds the ground it points at.
            GroundSurface.Current = new GroundSurface(heights, spriteMaterial, origin, pixelCamera);

            ConfigureMap(blocked, baked, authored, spawnPosition);

            // The camera looks at the middle of the map until it has a character to follow.
            _follow = pixelCamera.GetComponent<CameraFollow>();
            if (!_follow) throw new InvalidOperationException("The generated location's camera needs a camera follow.");
            pixelCamera.Focus = new Vector2(maps.Width, maps.Height) * 0.5f;
        }

        private void ConfigureMap(List<Vector2Int> blocked, BakedIsland baked, AuthoredTerrain authored, Vector2? spawnPosition)
        {
            // The identity other systems look up for the current map; its tiles come from the maps above.
            var map = gameObject.AddComponent<VulcanusImportedMap>();
            var maps = _groundCanvas.Maps;
            map.Configure(authoredTerrain ? authoredTerrain.MapId : mapId,
                authoredTerrain ? authoredTerrain.MapName : mapId, maps.Width, maps.Height, LowResCamera.PixelsPerUnit);
            map.GroundCanvas = _groundCanvas;
            map.SetNavigationCostGrid(maps.CreateNavigationGrid(blocked));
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
            // The map manager creates overlay tilemaps under this grid.
            new GameObject("Grid", typeof(Grid)).transform.SetParent(transform, false);

            if (spawnPosition is { } position)
            {
                var spawn = new GameObject("Spawn point", typeof(SpawnPoint));
                spawn.transform.SetParent(transform, false);
                spawn.transform.position = position;
            }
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
        private GroundCanvas BuildScenery(Scenery scenery, WorldMaps maps, TerrainHeightField heights,
            GroundMaterialMap materials, BakedIsland baked, IReadOnlyList<Vector2Int> treeTiles, int houseLevel,
            out List<CliffCurve> cliffCurves)
        {
            var canvas = new GroundCanvas(materials, maps, heights, terrainPalette, generation.seed, baked);
            var land = scenery.CreateLand(heights, materials, canvas, landMaterial, baked != null ? Scenery.SeaLevel : null);
            // On an island the beach meets the sea without a cliff, so cliffs start at the drops onto the beach.
            cliffCurves = scenery.CreateCliffs(land, heights, cliff, cliffMaterial, cliffShadowMaterial, baked != null ? 2 : 1);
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
            if (Application.isPlaying && terrainPreview)
            {
                var preview = new GameObject("Terrain preview", typeof(TerrainPreview));
                preview.transform.SetParent(transform, false);
                preview.transform.position = MapManager.TileVisualOffset;
                preview.GetComponent<TerrainPreview>().Show(heights, materials, terrainPreviewMaterial, land, pixelCamera);
            }
            return canvas;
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
            BuildScenery(scenery, baked.Maps, CreateHeights(baked.Maps, true), baked.Materials, baked, baked.Trees, 0, out _);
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
            Follow(_characters.MainCharacter);

            // The low-res camera's display covers the whole screen, so the main camera draws nothing here. It stays enabled,
            // as the pointer, prompts and dialogue read Camera.main.
            _mainCamera = UnityEngine.Camera.main;
            if (!_mainCamera) throw new InvalidOperationException("The generated location needs a camera tagged MainCamera.");
            _mainCameraMask = _mainCamera.cullingMask;
            _mainCamera.cullingMask = 0;
        }

        private UnityEngine.Camera _mainCamera;
        private int _mainCameraMask;

        public void OnEvent(MainCharacterChangedEvent e) => Follow(e.MainCharacter);

        public void OnEvent(CharacterLocationEvent e)
        {
            if (e.Entered) AttachTerrain(e.Character);
            else if (_characterEffects.Remove(e.Character, out var characterEffects)) DetachTerrain(characterEffects);
        }

        private void Follow(GameCharacter character)
        {
            if (character) _follow.Follow(AttachTerrain(character));
        }

        private TerrainMovement AttachTerrain(GameCharacter character)
        {
            if (_characterEffects.TryGetValue(character, out var characterEffects)) return characterEffects.Movement;
            var movement = character.gameObject.AddComponent<TerrainMovement>();
            movement.Bind(_ground, _ledges, spriteMaterial, airShadows, shadowMaterial);
            characterEffects = character.gameObject.AddComponent<MovementEffects>();
            characterEffects.Bind(effects, _groundCanvas.Materials, _ground, shadowMaterial, transform, _footprint);
            _characterEffects.Add(character, characterEffects);
            return movement;
        }

        private static void DetachTerrain(MovementEffects characterEffects)
        {
            Destroy(characterEffects);
            Destroy(characterEffects.Movement);
        }

        private void OnDestroy()
        {
            // The main camera outlives the location, except when the game quits.
            if (_mainCamera) _mainCamera.cullingMask = _mainCameraMask;
            foreach (var characterEffects in _characterEffects.Values) DetachTerrain(characterEffects);
            _look?.Dispose();
            _scenery?.Dispose();
            GroundSurface.Current = null;
        }
    }
}
