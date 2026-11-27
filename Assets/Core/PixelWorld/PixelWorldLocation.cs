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

        [SerializeField] private WorldGenerationSettings generation = new()
        {
            seed = 1, width = 96, height = 96, levels = 4, hillSize = 28,
            pathCellSize = 14, pathWidth = 0.08f, patchSize = 6, patchAmount = 0.15f,
        };

        [Header("Terrain")]
        [Tooltip("Material with the PixelWorld/Ground shader.")]
        [SerializeField] private Material groundMaterial;
        [SerializeField] private GroundMaterialColors[] groundColors =
        {
            new(GroundMaterial.Sand, new Color32(214, 190, 130, 255), new Color32(184, 156, 100, 255)),
            new(GroundMaterial.Dirt, new Color32(176, 124, 78, 255), new Color32(142, 96, 60, 255)),
            new(GroundMaterial.Mud, new Color32(112, 82, 62, 255), new Color32(84, 60, 48, 255)),
            new(GroundMaterial.Gravel, new Color32(152, 146, 134, 255), new Color32(114, 108, 102, 255)),
            new(GroundMaterial.Stone, new Color32(128, 124, 124, 255), new Color32(92, 88, 94, 255)),
            new(GroundMaterial.ForestFloor, new Color32(98, 92, 50, 255), new Color32(72, 68, 38, 255)),
            new(GroundMaterial.Grass, new Color32(92, 140, 60, 255), new Color32(64, 106, 44, 255)),
            new(GroundMaterial.Cobblestone, new Color32(172, 162, 150, 255), new Color32(110, 100, 98, 255)),
        };
        [Tooltip("Cliff sheet: top face on the left half, body face on the right.")]
        [SerializeField] private Texture2D cliffTiles;
        [Tooltip("Material with the PixelWorld/Terrain shader, used for the cliff faces.")]
        [SerializeField] private Material terrainMaterial;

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

        private PixelWorldLook _look;
        private PixelWorldScenery _scenery;
        private GameCharacter _bound;

        private void Awake()
        {
            if (string.IsNullOrWhiteSpace(mapId) || !pixelCamera || !groundMaterial || !cliffTiles || !terrainMaterial || !spriteMaterial
                || !hybridMaterial || !tree || !houseKit || !houseMaterial)
                throw new InvalidOperationException("The pixel world location needs its map ID, camera, cliff tiles, materials, tree and house kit.");

            Maps = _generator.Generate(generation);
            var houseLevel = PixelWorldScenery.FlattenHouseGround(Maps, house);
            var treeTiles = PickTreeTiles();
            Materials = _generator.GenerateMaterials(Maps, generation);
            // Forest floor under the trees and a cobbled yard along the front of the house.
            foreach (var tile in treeTiles) Materials.FillTiles(new RectInt(tile, Vector2Int.one), GroundMaterial.ForestFloor);
            var footprint = house.Footprint;
            Materials.FillTiles(new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, 1), GroundMaterial.Cobblestone);

            var origin = MapManager.TileVisualOffset;
            var occluders = new OccluderField(Maps);
            foreach (var tile in treeTiles) occluders.AddTree(tile + new Vector2(0.5f, 0.5f), treeProxy);
            occluders.AddHouse(house, houseLevel);
            _look = new PixelWorldLook(Maps, occluders, shadowPerLevel, awayTint, shadowTint, origin);

            _scenery = new PixelWorldScenery(Maps, origin, transform);
            _scenery.CreateGround(Materials, groundColors, groundMaterial);
            _scenery.CreateCliffs(cliffTiles, terrainMaterial);
            _scenery.CreateTrees(treeTiles, tree, treeGroundPixel, treeProxy, hybridMaterial);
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
            // Follow the character's snapped ground point so it stays still while the world moves in whole texels.
            var focus = _bound ? (Vector2)_bound.transform.position : new Vector2(Maps.Width, Maps.Height) * 0.5f;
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
            upright.Bind(Maps, spriteMaterial, MapManager.TileVisualOffset);
            _bound = character;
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
                    || !used.Add(tile))
                    continue;
                tiles.Add(tile);
            }

            return tiles;
        }
    }
}
