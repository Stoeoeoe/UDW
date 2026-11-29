using System;
using System.Collections.Generic;
using Character;
using Core.Events;
using Core.Location;
using Core.Tile;
using Core.Tile.Vulcanus;
using UnityEngine;
using VContainer;

namespace Core.PixelWorld
{
    /// <summary>
    /// A location whose world is generated at runtime and drawn as a pixel world. It generates its maps when the scene
    /// wakes, before the level manager enters the location, so <see cref="MapManager"/> reads them as the location's tiles.
    /// The scenery sits half a tile below the logical cells (<see cref="MapManager.TileVisualOffset"/>), the same
    /// convention imported maps follow, so movement, navigation and interaction rules stay the same.
    /// The main character's sprite stands upright and the pixel world camera follows the character.
    /// </summary>
    public sealed class PixelWorldLocation : MonoBehaviour, IEventListener<MainCharacterChangedEvent>
    {
        [Inject] private WorldMapGenerator _generator;
        [Inject] private CharacterManager _characters;

        [Tooltip("Namespaced map ID other systems (routines, Lua) see for this location.")]
        [SerializeField] private string mapId = "base:generated_world";
        [SerializeField] private PixelWorldCamera pixelCamera;

        [Tooltip("Replace the generated world with the hand-made slope showcase, without trees.")]
        [SerializeField] private bool slopeShowcase;

        [SerializeField] private WorldGenerationSettings generation = new()
        {
            seed = 1, width = 96, height = 96, levels = 4, hillSize = 28,
            pathCellSize = 14, pathWidth = 0.08f, patchSize = 6, patchAmount = 0.05f, minimumPlateau = 40, rampSpacing = 10, rampWidth = 3, northRise = 1.5f,
        };

        [Header("Terrain")]
        [Tooltip("Material with the PixelWorld/Land shader.")]
        [SerializeField] private Material landMaterial;
        [Tooltip("Ground sheet: one row of sample tiles per ground material, in material order from the top.")]
        [SerializeField] private Texture2D groundTiles;
        [Tooltip("Cliff sheet: top face on the left half, body face on the right.")]
        [SerializeField] private Texture2D cliffTiles;

        [Header("Look")]
        [SerializeField] private Vector2 shadowPerLevel = new(0f, 0.3f);
        [SerializeField] private Color awayTint = new(0.72f, 0.72f, 0.9f);
        [SerializeField] private Color shadowTint = new(0.52f, 0.55f, 0.8f);
        [Tooltip("Material with the PixelWorld/Sprite shader, used for characters.")]
        [SerializeField] private Material spriteMaterial;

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

        private PixelWorldLook _look;
        private PixelWorldScenery _scenery;
        private GameCharacter _bound;
        private UprightSprite _boundUpright;

        private void Awake()
        {
            if (string.IsNullOrWhiteSpace(mapId) || !pixelCamera || !landMaterial || !groundTiles || !cliffTiles || !spriteMaterial
                || !hybridMaterial || !tree || !houseKit || !houseMaterial)
                throw new InvalidOperationException("The pixel world location needs its map ID, camera, ground and cliff tiles, materials, tree and house kit.");

            Maps = slopeShowcase ? SlopeShowcase.CreateMaps(generation.width, generation.height) : _generator.Generate(generation);
            var houseLevel = PixelWorldScenery.FlattenHouseGround(Maps, house);
            var footprint = house.Footprint;
            if (!slopeShowcase)
                _generator.AddRamps(Maps, generation,
                    new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, footprint.height + 2));
            var treeTiles = slopeShowcase ? new List<Vector2Int>() : PickTreeTiles();
            Materials = slopeShowcase ? SlopeShowcase.CreateMaterials(Maps) : _generator.GenerateMaterials(Maps, generation);
            // A cobbled yard along the front of the house.
            Materials.FillTiles(new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, 1), GroundMaterial.Cobblestone);

            var origin = MapManager.TileVisualOffset;
            var occluders = new OccluderField(Maps);
            foreach (var tile in treeTiles) occluders.AddTree(tile + new Vector2(0.5f, 0.5f), treeProxy);
            occluders.AddHouse(house, houseLevel);
            _look = new PixelWorldLook(Maps, occluders, shadowPerLevel, awayTint, shadowTint, origin);

            _scenery = new PixelWorldScenery(Maps, origin, transform);
            Heights = new TerrainHeightField(Maps, generation.seed);
            _scenery.CreateLand(Heights, Materials, groundTiles, cliffTiles, landMaterial);
            _scenery.CreateCliffCollision(Heights);
            _scenery.CreateTrees(treeTiles, Heights, tree, treeGroundPixel, treeProxy, hybridMaterial);
            _scenery.CreateHouse(house, houseLevel, houseKit, houseMaterial);

            // The identity other systems look up for the current map; its tiles come from the maps above.
            gameObject.AddComponent<VulcanusImportedMap>().Configure(mapId, mapId, Maps.Width, Maps.Height, PixelWorldCamera.PixelsPerUnit);
            // Farmland and overlay tilemaps are created by the map manager under this grid.
            new GameObject("Grid", typeof(Grid)).transform.SetParent(transform, false);

            // Spawn in front of the house door. Characters stand about a tile below their root (their feet and collider),
            // so the root goes on the house's front edge and the feet on the levelled margin, clear of the house collider.
            var spawn = new GameObject("Spawn point", typeof(SpawnPoint));
            spawn.transform.SetParent(transform, false);
            spawn.transform.position = new Vector3(house.origin.x + house.doorColumn + 0.5f, house.origin.y, 0);
        }

        private void OnEnable() => this.Subscribe();

        private void OnDisable() => this.Unsubscribe();

        private void Start()
        {
            if (_characters.MainCharacter) Bind(_characters.MainCharacter);
        }

        private void OnDestroy()
        {
            _look?.Dispose();
            _scenery?.Dispose();
        }

        public void OnEvent(MainCharacterChangedEvent e)
        {
            if (e.MainCharacter) Bind(e.MainCharacter);
        }

        private void LateUpdate()
        {
            // Follow the character where it is drawn, raised by the height it stands on, so it stays still on screen
            // on ramps too while the world moves in whole texels.
            var focus = _bound
                ? (Vector2)_bound.transform.position
                  + Vector2.up * Heights.GroundHeight(_boundUpright.GroundPoint - MapManager.TileVisualOffset)
                : new Vector2(Maps.Width, Maps.Height) * 0.5f;
            pixelCamera.Focus = (Vector2)Vector2Int.RoundToInt(focus * PixelWorldCamera.PixelsPerUnit) / PixelWorldCamera.PixelsPerUnit;
        }

        /// <summary>Stands the character's animated sprite upright on the terrain; its logic stays on XY.</summary>
        private void Bind(GameCharacter character)
        {
            if (character == _bound) return;
            var animator = character.GetComponentInChildren<Animator>(true);
            var graphics = animator ? animator.GetComponent<SpriteRenderer>() : null;
            if (!graphics || graphics.transform == character.transform)
                throw new InvalidOperationException($"Character '{character.name}' needs its animated sprite on a child object.");
            var upright = graphics.GetComponent<UprightSprite>();
            if (!upright) upright = graphics.gameObject.AddComponent<UprightSprite>();
            upright.Bind(Heights, spriteMaterial, MapManager.TileVisualOffset);
            character.Controller.SpeedScale = direction => SlopeSpeedScale(upright.GroundPoint, direction);
            _bound = character;
            _boundUpright = upright;
        }

        /// <summary>How far ahead the ground is sampled to find the slope under a walking character, in tiles.</summary>
        private const float SlopeProbe = 0.25f;

        /// <summary>
        /// Keeps a character's on-screen speed constant on ramps. Height h shows h higher on screen, so walking along a
        /// direction that climbs or descends m levels per tile moves the sprite by (d.x, d.y + m) on screen per tile;
        /// the speed is divided by that length. Height changes too steep for a ramp are cliffs the character cannot cross
        /// and count as flat.
        /// </summary>
        private float SlopeSpeedScale(Vector2 ground, Vector2 direction)
        {
            var origin = MapManager.TileVisualOffset;
            var here = Heights.GroundHeight(ground - origin);
            var ahead = Heights.GroundHeight(ground + direction * SlopeProbe - origin);
            var climb = (ahead - here) / SlopeProbe;
            if (Mathf.Abs(climb) > 1.01f) return 1;
            return 1 / new Vector2(direction.x, direction.y + climb).magnitude;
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
