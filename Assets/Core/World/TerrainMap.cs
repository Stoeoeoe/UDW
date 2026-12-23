using System;
using System.Collections.Generic;
using System.Linq;
using Character;
using Core.Events;
using Core.Location;
using Core.Scripting;
using Core.Tile;
using Core.Tile.Vulcanus;
using Core.TimeAndWeather;
using UnityEngine;
using UnityEngine.SceneManagement;
using VContainer;

namespace Core.World
{
    /// <summary>Binds an imported 3D terrain to the camera, farmland and characters when its scene is played.</summary>
    public sealed class TerrainMap : MonoBehaviour, IEventListener<CharacterLocationEvent>
    {
        private static readonly Vector2 Origin = MapManager.TileVisualOffset;
        private static readonly int PaintedGround = Shader.PropertyToID("_PaintedGround");
        private const string CollisionLayer = "Obstacles";

        [SerializeField] private TerrainMapStyle style;
        [Tooltip("The project's game light: how far shadows reach per level, where the light shading faces stands (as the " +
            "shadows it would cast per level), and the away and shadow tints.")]
        [SerializeField] private Vector2 shadowPerLevel;
        [SerializeField] private Vector2 shadePerLevel;
        [SerializeField] private Color awayTint;
        [SerializeField] private Color shadowTint;
        [SerializeField] private Transform sceneryRoot;
        [SerializeField] private MeshRenderer land;
        [SerializeField] private MeshRenderer cliffs;
        [SerializeField] private float[] aprons;
        [SerializeField] private Sprite footprint;
        [SerializeField] private MeshRenderer ocean;
        [SerializeField] private Texture2D oceanDistances;
        [SerializeField] private MeshRenderer[] ponds;
        [SerializeField] private Texture2D pondDistances;
        [SerializeField] private float[] inlandDistances;
        [SerializeField] private bool terrainPreview;
        [SerializeField] private Material terrainPreviewMaterial;
        [SerializeField] private MeshCollider physicalTerrain;

        [Inject] private CharacterManager _characters;
        [Inject] private GameClock _clock;
        [Inject] private WeatherManager _weather;
        [Inject] private LuaRuntime _lua;
        private readonly Dictionary<GameCharacter, MovementEffects> _movement = new();
        private TerrainGround _ground;
        private GroundCanvas _canvas;
        private TerrainDefinition[] _terrainDefinitions;
        private WorldLook _look;
        private CameraFollow _follow;
        private GroundSurface _surface;

        internal TerrainMapStyle Style => style;

#if UNITY_EDITOR
        internal static TerrainMap Bake(VulcanusImportedMap map, TerrainMapStyle style, VulcanusProject.GameLightDefinition light,
            Action<UnityEngine.Object> addAsset)
        {
            style.Validate(map);
            if (!light.Authored)
                throw new InvalidOperationException($"Map '{map.MapId}' needs the project's game light; set it in Vulcanus's project settings.");
            var terrain = map.gameObject.AddComponent<TerrainMap>();
            terrain.style = style;
            terrain.shadowPerLevel = light.ShadowPerLevel;
            terrain.shadePerLevel = light.ShadePerLevel;
            terrain.awayTint = light.awayTint;
            terrain.shadowTint = light.shadowTint;
            var source = new TerrainSource(map, style);
            terrain.BakeScenery(map, source, addAsset);
            return terrain;
        }

        private void BakeScenery(VulcanusImportedMap map, TerrainSource source, Action<UnityEngine.Object> addAsset)
        {
            var root = new GameObject("Terrain scenery");
            sceneryRoot = root.transform;
            sceneryRoot.SetParent(transform, false);
            var maps = source.Maps;
            var terrain = source.Terrain;
            var heights = source.Heights;
            var blocked = new List<Vector2Int>(source.Trees);
            using var scenery = new Scenery(maps, Origin, sceneryRoot);
            inlandDistances = source.HasSea ? ShoreDistances.MeasureInland(heights, ShoreSurf.AudibleRange, map.Rock) : null;
            var canvas = new GroundCanvas(source.Materials, maps, heights, style.terrainPalette, TerrainMapStyle.Seed, terrain,
                inlandDistances);
            var landObject = scenery.CreateLand(heights, source.Materials, canvas, style.landMaterial,
                source.HasSea ? Scenery.SeaLevel : null);
            land = landObject.GetComponent<MeshRenderer>();
            // Every drop between dry levels is a cliff; the lowest land meets the seabed below it without one.
            var lowestLand = Enumerable.Range(0, maps.Levels.Length).Where(i => !maps.Sea[i]).Min(i => maps.Levels[i]);
            var curves = scenery.CreateCliffs(landObject, heights, style.cliff, style.cliffMaterial, style.cliffShadowMaterial,
                lowestLand + 1);
            cliffs = sceneryRoot.Find("Cliffs").GetComponent<MeshRenderer>();
            aprons = CliffMeshBuilder.Aprons(curves, heights, style.cliff);
            footprint = scenery.CreateFootprintSprite();
            scenery.CreateLadders(heights, style.ladderSprite, style.spriteMaterial);
            scenery.CreateTrees(source.Trees, heights, style.tree, style.treeGroundPixel, style.treeProxy, style.hybridMaterial);
            if (source.HasSea)
            {
                var oceanProfile = map.OceanProfile ? map.OceanProfile : style.seaProfile;
                var oceanMaterial = oceanProfile.oceanMaterial ? oceanProfile.oceanMaterial : style.oceanMaterial;
                if (oceanMaterial.HasProperty("_SeabedTint"))
                    land.sharedMaterial.SetColor("_SeabedTint", oceanMaterial.GetColor("_SeabedTint"));
                ocean = scenery.CreateSea(heights, oceanProfile, oceanMaterial, map.SwellDirection,
                        style.terrainPalette.beachSlope, map.Rock, out oceanDistances)
                    .GetComponent<MeshRenderer>();
                scenery.CreateShoreCollision(heights);
            }
            if (terrain != null)
            {
                blocked.AddRange(terrain.Water);
                blocked.AddRange(terrain.SceneryBlockers.Keys);
                ponds = terrain.PondCount > 0
                    ? scenery.CreatePonds(map.DrawnWater, terrain.PondWater, terrain.PondCount, style.pondMaterial,
                        style.seaProfile, out pondDistances)
                    : Array.Empty<MeshRenderer>();
                scenery.CreateDecorations(terrain.Decorations, heights, style.spriteMaterial);
                scenery.CreatePlaceholders(terrain.Placeholders, heights);
            }
            foreach (var standing in source.Buildings)
            {
                blocked.AddRange(standing.Blocked);
                scenery.CreateBuilding(standing.Placed, standing.Level, standing.Blocked);
            }
            // A test course has no terrain, and none of the map's rock either.
            if (terrain != null && map.Rock)
            {
                scenery.CreateRock(map.Rock);
                scenery.CreateRockCollision(map.Rock);
                blocked.AddRange(map.Rock.BlockedTiles());
            }
            scenery.CreateEnclosure(WalkableArea.Find(maps, blocked), blocked);
            var navigation = maps.CreateNavigationGrid(blocked);
            navigation.BakeTerrainSteps();
            map.SetNavigationCostGrid(navigation);
            if (source.Spawn is { } position)
            {
                var spawn = new GameObject("Spawn point", typeof(SpawnPoint));
                spawn.transform.SetParent(sceneryRoot, false);
                spawn.transform.localPosition = position;
            }
            var collision = new GameObject("3D terrain collision", typeof(MeshCollider));
            collision.transform.SetParent(sceneryRoot, false);
            collision.transform.localPosition = Origin;
            physicalTerrain = collision.GetComponent<MeshCollider>();
            physicalTerrain.sharedMesh = CliffCollision.Build(heights, maps, curves, style.cliff);
            foreach (var standing in source.Buildings)
                TerrainCollision.CreateBuilding(collision.transform, standing);
            scenery.CreateBlockers(collision.transform, heights, source.Trees, terrain?.Water ?? Array.Empty<Vector2Int>());
            if (terrain != null)
                foreach (var (tile, obstacleHeight) in terrain.SceneryBlockers)
                {
                    var level = maps.LevelAt(tile.x, tile.y);
                    Scenery.CreateTileBlocker(collision.transform, tile, "Scenery collision", level - 1, level + obstacleHeight);
                }
            TerrainCollision.CreateBoundary(collision.transform, maps, -1, heights.TopLevel + 2);
            var layer = LayerMask.NameToLayer(CollisionLayer);
            if (layer < 0)
                throw new InvalidOperationException($"Terrain map '{map.MapId}' needs the '{CollisionLayer}' collision layer.");
            foreach (var holder in collision.GetComponentsInChildren<Collider>())
                holder.gameObject.layer = layer;
            scenery.TransferAssets(addAsset);
            addAsset(physicalTerrain.sharedMesh);
        }
#endif

        private void Awake()
        {
            var map = GetComponent<VulcanusImportedMap>();
            style.effects.Validate();
            TerrainSource source;
#if UNITY_EDITOR
            if (TestCourse is { } course)
            {
                sceneryRoot.gameObject.SetActive(false);
                physicalTerrain = null;
                source = course;
                BakeScenery(map, source, _testAssets.Add);
            }
            else
#endif
                source = new TerrainSource(map, style);
            if (!physicalTerrain)
                throw new InvalidOperationException($"Terrain map '{map.MapId}' is missing its baked 3D collision.");
            var pixelCamera = gameObject.scene.GetRootGameObjects()
                .Select(root => root.GetComponentInChildren<LowResCamera>()).FirstOrDefault(camera => camera);
            if (!pixelCamera || !pixelCamera.TryGetComponent(out _follow))
                throw new InvalidOperationException($"Terrain map '{map.MapId}' needs a low-resolution camera with CameraFollow.");
            pixelCamera.Focus = new Vector2(source.Maps.Width, source.Maps.Height) * 0.5f;

            _look = ApplyLook(map, source);
            _canvas = new GroundCanvas(source.Materials, source.Maps, style.terrainPalette,
                (Texture2D)land.sharedMaterial.GetTexture(PaintedGround), source.Terrain, source.HasSea);
            var properties = new MaterialPropertyBlock();
            properties.SetTexture(PaintedGround, _canvas.Texture);
            land.SetPropertyBlock(properties);
            cliffs.SetPropertyBlock(properties, 0);
            map.GroundCanvas = _canvas;
            _ground = new TerrainGround(source.Heights, source.Maps.Ladders, aprons);
            _surface = new GroundSurface(source.Heights, style.spriteMaterial, Origin, pixelCamera);
            GroundSurface.Current = _surface;
            _terrainDefinitions = style.terrainPalette.ByMaterial();
            if (ocean)
                ocean.gameObject.AddComponent<ShoreSurf>().Configure(_characters, ocean.sharedMaterial, source.Heights,
                    inlandDistances, style.terrainPalette.surfLoop);
            if (style.shadowMaterial && style.terrainPalette.atmospheres is { Length: > 0 })
            {
                var atmosphere = new GameObject("Island atmosphere", typeof(IslandAtmosphere));
                atmosphere.transform.SetParent(transform, false);
                atmosphere.GetComponent<IslandAtmosphere>().Configure(pixelCamera, source.Maps, source.Materials,
                    source.Heights, map.Rock, style.shadowMaterial, Origin, source.HasSea,
                    style.terrainPalette, map.AtmosphereIds, _clock, _weather, _lua);
            }
            if (terrainPreview)
            {
                var preview = new GameObject("Terrain preview", typeof(TerrainPreview));
                preview.transform.SetParent(transform, false);
                preview.transform.localPosition = Origin;
                preview.GetComponent<TerrainPreview>().Show(source.Heights, source.Materials, terrainPreviewMaterial,
                    land.gameObject, pixelCamera, physicalTerrain);
            }
        }

        internal WorldLook ApplyPreview()
        {
            var map = GetComponent<VulcanusImportedMap>();
            return ApplyLook(map, new TerrainSource(map, style));
        }

        private WorldLook ApplyLook(VulcanusImportedMap map, TerrainSource source)
        {
            if (ocean)
            {
                var oceanProfile = map.OceanProfile ? map.OceanProfile : style.seaProfile;
                Scenery.ApplyWater(ocean, oceanProfile, oceanDistances, Scenery.SeaShoreRange, map.SwellDirection,
                    style.terrainPalette.beachSlope);
            }
            foreach (var pond in ponds) Scenery.ApplyWater(pond, style.seaProfile, pondDistances, Scenery.PondShoreRange);
            var occluders = new OccluderField(source.Maps);
            foreach (var tree in source.Trees) occluders.AddTree(tree + new Vector2(0.5f, 0.5f), style.treeProxy);
            foreach (var standing in source.Buildings)
                occluders.AddBuilding(standing.Placed.building, standing.Placed.origin, standing.Level);
            if (source.Terrain != null && map.Rock) occluders.AddRock(map.Rock);
            return new WorldLook(source.Maps, occluders, shadowPerLevel, shadePerLevel, awayTint, shadowTint, Origin);
        }

        private void OnEnable() => this.Subscribe<CharacterLocationEvent>();
        private void OnDisable() => this.Unsubscribe<CharacterLocationEvent>();

        public void OnEvent(CharacterLocationEvent change)
        {
            var character = change.Character;
            if (!change.Entered)
            {
                if (_movement.Remove(character, out var departing)) Detach(departing);
                return;
            }
            if (SceneManager.GetActiveScene() != gameObject.scene || _movement.ContainsKey(character)) return;
            var movement = character.gameObject.AddComponent<TerrainMovement>();
            movement.Bind(_ground, style.spriteMaterial, style.airShadows, style.shadowMaterial, physicalTerrain);
            var effects = character.gameObject.AddComponent<MovementEffects>();
            effects.Bind(style.effects, _canvas.Materials, _ground, style.shadowMaterial, transform, footprint, _terrainDefinitions);
            _movement.Add(character, effects);
            if (character == _characters.MainCharacter) _follow.Follow(movement);
        }

        private static void Detach(MovementEffects effects)
        {
            if (!effects) return;
            effects.Movement.UnbindPhysicalMovement();
            Destroy(effects.Movement);
            Destroy(effects);
        }

        private void OnDestroy()
        {
            foreach (var effects in _movement.Values) Detach(effects);
            _look?.Dispose();
            if (_canvas != null) Destroy(_canvas.Texture);
            if (GroundSurface.Current == _surface) GroundSurface.Current = null;
#if UNITY_EDITOR
            foreach (var asset in _testAssets) Destroy(asset);
#endif
        }

#if UNITY_EDITOR
        internal static TerrainSource TestCourse { get; set; }
        private readonly List<UnityEngine.Object> _testAssets = new();

        private void OnDrawGizmosSelected()
        {
            if (!physicalTerrain) return;
            var previousMatrix = Gizmos.matrix;
            var previousColor = Gizmos.color;
            Gizmos.matrix = physicalTerrain.transform.localToWorldMatrix;
            Gizmos.color = new Color(0.2f, 0.9f, 1);
            Gizmos.DrawWireMesh(physicalTerrain.sharedMesh);
            Gizmos.matrix = previousMatrix;
            Gizmos.color = previousColor;
        }
#endif

        /// <summary>A placed building on its ground level, with the tiles it blocks: its footprint but the entrance.</summary>
        internal sealed class StandingBuilding
        {
            public VulcanusImportedMap.PlacedBuilding Placed { get; }
            public int Level { get; }
            public IReadOnlyList<Vector2Int> Blocked { get; }

            public StandingBuilding(VulcanusImportedMap map, WorldMaps maps, VulcanusImportedMap.PlacedBuilding placed)
            {
                Placed = placed;
                var building = placed.building;
                var tiles = building.Footprint.Select(tile => placed.origin + tile).ToArray();
                Level = int.MinValue;
                foreach (var tile in tiles)
                {
                    if (tile.x < 0 || tile.y < 0 || tile.x >= maps.Width || tile.y >= maps.Height)
                        throw new InvalidOperationException($"Building '{placed.instanceId}' on map '{map.MapId}' stands outside the map.");
                    var level = maps.LevelAt(tile.x, tile.y);
                    if (Level == int.MinValue) Level = level;
                    if (level != Level || maps.SlopeAt(tile.x, tile.y) != TileSlope.Flat)
                        throw new InvalidOperationException(
                            $"Map '{map.MapId}' must have level ground under building '{placed.instanceId}' ({building.BuildingId}) at {tile}.");
                }
                var entrance = placed.origin + building.Entrance;
                Blocked = tiles.Where(tile => tile != entrance).ToArray();
            }
        }

        internal sealed class TerrainSource
        {
            public WorldMaps Maps { get; }
            public GroundMaterialMap Materials { get; }
            public TerrainHeightField Heights { get; }
            public IReadOnlyList<Vector2Int> Trees { get; } = Array.Empty<Vector2Int>();

            /// <summary>The map's terrain; none on a test course built from its maps alone.</summary>
            public MapTerrain Terrain { get; }

            public bool HasSea => Terrain?.HasSea == true;
            public IReadOnlyList<StandingBuilding> Buildings { get; } = Array.Empty<StandingBuilding>();
            public Vector2? Spawn { get; }

            public TerrainSource(VulcanusImportedMap map, TerrainMapStyle style)
            {
                Terrain = new MapTerrain(map, style.terrainPalette.mapTerrain, style.tree.ObjectId);
                Maps = Terrain.Maps;
                Materials = Terrain.Materials;
                Trees = Terrain.Trees;
                if (Terrain.Landing is { } landing) Spawn = landing + new Vector2(0.5f, 1);
                Buildings = map.PlacedBuildings.Select(placed => new StandingBuilding(map, Maps, placed)).ToArray();
                Heights = new TerrainHeightField(Maps, TerrainMapStyle.Seed);
                if (HasSea)
                    Heights.RaiseShelf(ShoreDistances.Measure(Heights, Scenery.SeaShoreRange, map.Rock), style.terrainPalette.beachSlope, 1);
            }

#if UNITY_EDITOR
            internal TerrainSource(WorldMaps maps, GroundMaterialMap materials, IReadOnlyList<Vector2Int> trees, Vector2 spawn)
            {
                Maps = maps;
                Materials = materials;
                Trees = trees;
                Spawn = spawn;
                Heights = new TerrainHeightField(maps, TerrainMapStyle.Seed);
            }
#endif
        }
    }
}
