using System;
using System.Collections.Generic;
using Core.Spawning;
using Core.Tile.Water;
using Core.World;
using UnityEngine;
using UnityEngine.Tilemaps;

namespace Core.Tile.Vulcanus
{
    public class VulcanusImportedMap : MonoBehaviour
    {
        [Serializable]
        public struct TerrainCell
        {
            public int x;
            public int y;
            public string terrainId;
            public TerrainType terrainType;
        }

        /// <summary>
        /// One terrain's weight, 0 to 255, in each ground cell of an outdoor map: <see cref="GroundMaterialMap.CellsPerTile"/>
        /// cells along each side of a tile, row-major from the map's south-west corner. A cell's weights add up to 255,
        /// or to 0 where no terrain covers it, and at most two terrains share a cell.
        /// </summary>
        [Serializable]
        public struct TerrainWeights
        {
            public string terrainId;
            public byte[] weights;
        }

        /// <summary>
        /// A road painted as a curve on a baked island: points in tile units from the map's south-west corner, the
        /// painted width in tiles and the terrain it is painted with.
        /// </summary>
        [Serializable]
        public struct RoadPath
        {
            public Vector2[] points;
            public float width;
            public string terrainId;
            /// <summary>Whether the road's start or end meets a gap in it, where it fades into the ground.</summary>
            public bool fadesIn, fadesOut;
            /// <summary>Whether the road is a patchy trail, broken into patches over the ground, rather than a worn path.</summary>
            public bool patchy;
        }

        /// <summary>
        /// A drawn water layer's mask at the map's pixel resolution: for each pixel, row-major from the top-left, 0 for
        /// no water or a body's position in the layer plus one, run-length encoded as value and count pairs.
        /// </summary>
        [Serializable]
        public struct DrawnWaterMask
        {
            public int width;
            public int height;
            public int[] runs;

            /// <summary>The mask's values, one per pixel, row-major from the top-left.</summary>
            public byte[] Decode()
            {
                var values = new byte[width * height];
                var at = 0;
                for (var i = 0; i < runs.Length; i += 2)
                {
                    Array.Fill(values, (byte)runs[i], at, runs[i + 1]);
                    at += runs[i + 1];
                }
                return values;
            }
        }

        [SerializeField] private string mapId;
        [SerializeField] private string mapName;
        [SerializeField] private int width;
        [SerializeField] private int height;
        [SerializeField] private int tileSize;

        [Header("Tilemaps")]
        [SerializeField] private Tilemap terrainTilemap;
        [SerializeField] private Tilemap farmlandTilemap;
        [SerializeField] private Tilemap plowedTilemap;
        [SerializeField] private Tilemap irrigatedTilemap;
        [SerializeField] private Tilemap overlayTilemap;
        [SerializeField] private Tilemap[] floorSurfaces = Array.Empty<Tilemap>();

        [Header("Terrain")]
        [SerializeField] private TerrainCell[] terrainCells;
        [Tooltip("An outdoor map's ground as terrain weights per cell; empty on indoor maps, whose ground is the terrain cells.")]
        [SerializeField] private TerrainWeights[] groundWeights = Array.Empty<TerrainWeights>();
        [SerializeField] private AuthoredSpawnPlacement[] persistentEntities = Array.Empty<AuthoredSpawnPlacement>();

        [Header("Navigation")]
        [SerializeField] private NavigationCostGrid navigationCosts;

        [Header("Relief")]
        [Tooltip("Ground level per tile, row-major from the south-west corner; negative is water depth. Empty for flat maps.")]
        [SerializeField] private int[] reliefLevels = Array.Empty<int>();
        [SerializeField] private float[] reliefMoisture = Array.Empty<float>();
        [SerializeField] private TileSlope[] reliefSlopes = Array.Empty<TileSlope>();
        [Tooltip("Ladders, each given by the tile at its foot, south of a straight cliff one level high.")]
        [SerializeField] private Vector2Int[] ladders = Array.Empty<Vector2Int>();
        [SerializeField] private string[] atmosphereIds = Array.Empty<string>();

        [Header("Roads")]
        [Tooltip("The baked island's roads as curves, painted over the ground.")]
        [SerializeField] private RoadPath[] roads = Array.Empty<RoadPath>();
        [Tooltip("The tiles the island's roads mostly cover, from its roads layer, with the road's terrain.")]
        [SerializeField] private TerrainCell[] roadCells = Array.Empty<TerrainCell>();

        [Header("Water")]
        [Tooltip("The map's drawn water layers, each holding its bodies' surfaces and banks as children.")]
        [SerializeField] private Tilemap[] drawnWater = Array.Empty<Tilemap>();
        [Tooltip("Each drawn water layer's mask, in the same order as its layers.")]
        [SerializeField] private DrawnWaterMask[] drawnWaterMasks = Array.Empty<DrawnWaterMask>();

        [Tooltip("The map's swell travel direction, from its location metadata; zero keeps the water profile's own.")]
        [SerializeField] private Vector2 swellDirection;
        [Tooltip("Optional ocean WaterProfile override from the map's location metadata; empty keeps the terrain style's sea profile.")]
        [SerializeField] private WaterProfile oceanProfile;

        /// <summary>A Vulcanus object placed on the map, with the map-local position of its bottom centre.</summary>
        [Serializable]
        public struct PlacedObject
        {
            public string objectId;
            public Vector2 position;
            public VulcanusObjectAsset asset;
        }

        [SerializeField] private PlacedObject[] placedObjects = Array.Empty<PlacedObject>();

        /// <summary>A baked building placed on the map, with the tile its origin (the massing's south-west corner) stands on.</summary>
        [Serializable]
        public struct PlacedBuilding
        {
            public string instanceId;
            public Vector2Int origin;
            public BakedBuilding building;
        }

        [SerializeField] private PlacedBuilding[] placedBuildings = Array.Empty<PlacedBuilding>();

        [Tooltip("The map's rock as Vulcanus baked it; none when the map has no rock.")]
        [SerializeField] private BakedRock rock;

        [Tooltip("The map's cliffs as Vulcanus baked them; none when the map has no cliffs.")]
        [SerializeField] private BakedCliffs cliffs;

        /// <summary>Tile art painted on the ground: a pixel rectangle of a tileset's sheet over the map tiles from <c>tile</c> up and right.</summary>
        [Serializable]
        public struct PlacedStamp
        {
            public string instanceId;
            public Texture2D sheet;
            public RectInt pixels;
            public Vector2Int tile;
        }

        [SerializeField] private PlacedStamp[] stamps = Array.Empty<PlacedStamp>();

        private Dictionary<Vector2Int, TerrainType> _terrainByCoord;

        public string MapId => mapId;
        public string MapName => mapName;
        public int Width => width;
        public int Height => height;
        public int TileSize => tileSize;
        internal GroundCanvas GroundCanvas { get; set; }
        public IReadOnlyList<AuthoredSpawnPlacement> PersistentEntities => persistentEntities;
        public void SetPersistentEntities(AuthoredSpawnPlacement[] placements) => persistentEntities = placements;

        public NavigationCostGrid NavigationCosts => navigationCosts;
        public void SetNavigationCostGrid(NavigationCostGrid grid) => navigationCosts = grid;

        /// <summary>Whether the map carries the ground shape of a baked island (<see cref="ReliefLevels"/>).</summary>
        public bool HasRelief => reliefLevels.Length > 0;
        public IReadOnlyList<int> ReliefLevels => reliefLevels;
        public IReadOnlyList<float> ReliefMoisture => reliefMoisture;
        public IReadOnlyList<TileSlope> ReliefSlopes => reliefSlopes;
        public IReadOnlyList<Vector2Int> Ladders => ladders;
        public IReadOnlyList<string> AtmosphereIds => atmosphereIds;

        public void SetRelief(int[] levels, TileSlope[] slopes, Vector2Int[] ladderFeet, float[] moisture = null, string[] atmospheres = null)
        {
            reliefLevels = levels;
            reliefMoisture = moisture ?? Array.Empty<float>();
            reliefSlopes = slopes;
            ladders = ladderFeet;
            atmosphereIds = atmospheres ?? Array.Empty<string>();
        }

        /// <summary>The objects of the map's object layers, which the map also shows as child objects.</summary>
        public IReadOnlyList<PlacedObject> PlacedObjects => placedObjects;
        public void SetPlacedObjects(PlacedObject[] objects) => placedObjects = objects;
        public IReadOnlyList<PlacedBuilding> PlacedBuildings => placedBuildings;
        public void SetPlacedBuildings(PlacedBuilding[] buildings) => placedBuildings = buildings;
        public BakedRock Rock => rock;
        public void SetRock(BakedRock baked) => rock = baked;
        public BakedCliffs Cliffs => cliffs;
        public void SetCliffs(BakedCliffs baked) => cliffs = baked;
        public IReadOnlyList<PlacedStamp> Stamps => stamps;
        public void SetStamps(PlacedStamp[] placed) => stamps = placed;

        /// <summary>The baked island's roads as curves (<see cref="RoadPath"/>); empty on other maps.</summary>
        public IReadOnlyList<RoadPath> Roads => roads;

        /// <summary>
        /// The tiles the island's roads mostly cover, with the road's terrain. They are kept apart from
        /// <see cref="TerrainCells"/>, which hold the ground under the roads.
        /// </summary>
        public IReadOnlyList<TerrainCell> RoadCells => roadCells;

        public void SetRoads(RoadPath[] paths, TerrainCell[] cells)
        {
            roads = paths;
            roadCells = cells;
        }

        /// <summary>
        /// The map's drawn water layers. Each holds a blocking gameplay tile, marked freshwater where the body is, on every
        /// cell that is mostly water, and its bodies' surfaces and banks as child tilemaps.
        /// </summary>
        public IReadOnlyList<Tilemap> DrawnWater => drawnWater;

        /// <summary>Each drawn water layer's mask, in the order of <see cref="DrawnWater"/>.</summary>
        public IReadOnlyList<DrawnWaterMask> DrawnWaterMasks => drawnWaterMasks;

        public void SetDrawnWater(Tilemap[] layers, DrawnWaterMask[] masks)
        {
            if (layers.Length != masks.Length) throw new ArgumentException("Each drawn water layer needs its mask.");
            drawnWater = layers;
            drawnWaterMasks = masks;
        }

        public Vector2 SwellDirection => swellDirection;
        public void SetSwellDirection(Vector2 direction) => swellDirection = direction;

        public WaterProfile OceanProfile => oceanProfile;
        public void SetOceanProfile(WaterProfile profile) => oceanProfile = profile;

        public Tilemap TerrainTilemap => terrainTilemap;
        public Tilemap FarmlandTilemap => farmlandTilemap;
        public Tilemap PlowedTilemap => plowedTilemap;
        public Tilemap IrrigatedTilemap => irrigatedTilemap;
        public Tilemap OverlayTilemap => overlayTilemap;
        /// <summary>Authored indoor floor coverage; each populated cell is a surface on its tilemap's floor.</summary>
        public IReadOnlyList<Tilemap> FloorSurfaces => floorSurfaces;
        public void SetFloorSurfaces(Tilemap[] layers) => floorSurfaces = layers;
        [SerializeField] private BoxCollider[] floorSupport = Array.Empty<BoxCollider>();
        public IReadOnlyList<BoxCollider> FloorSupport => floorSupport;
        public void SetFloorSupport(BoxCollider[] support) => floorSupport = support;

        public void Configure(string id, string displayName, int mapWidth, int mapHeight, int mapTileSize)
        {
            mapId = id;
            mapName = displayName;
            width = mapWidth;
            height = mapHeight;
            tileSize = mapTileSize;
        }

        public void SetTilemaps(
            Tilemap terrain,
            Tilemap farmland,
            Tilemap plowed,
            Tilemap irrigated,
            Tilemap overlay)
        {
            terrainTilemap = terrain;
            farmlandTilemap = farmland;
            plowedTilemap = plowed;
            irrigatedTilemap = irrigated;
            overlayTilemap = overlay;
        }

        public IReadOnlyList<TerrainCell> TerrainCells => terrainCells;

        public IReadOnlyList<TerrainWeights> GroundWeights => groundWeights;

        public void SetGroundWeights(TerrainWeights[] weights) => groundWeights = weights;

        public void SetTerrainCells(TerrainCell[] cells)
        {
            terrainCells = cells;
            _terrainByCoord = null;
        }

        public bool TryGetTerrainType(Vector2Int coordinates, out TerrainType terrainType)
        {
            BuildTerrainLookupIfNeeded();
            return _terrainByCoord.TryGetValue(coordinates, out terrainType);
        }

        private void BuildTerrainLookupIfNeeded()
        {
            if (_terrainByCoord != null)
                return;

            _terrainByCoord = new Dictionary<Vector2Int, TerrainType>();
            if (terrainCells == null)
                return;

            for (int i = 0; i < terrainCells.Length; i++)
            {
                var cell = terrainCells[i];
                _terrainByCoord[new Vector2Int(cell.x, cell.y)] = cell.terrainType;
            }
        }
    }
}
