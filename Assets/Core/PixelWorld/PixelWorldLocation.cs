using System;
using System.Collections.Generic;
using System.Linq;
using Character;
using Core.Events;
using Core.Location;
using Core.Tile;
using Core.Tile.Vulcanus;
using UnityEngine;
using Input;
using VContainer;

namespace Core.PixelWorld
{
    /// <summary>
    /// A location whose world is generated at runtime and drawn as a pixel world. It generates its maps when the scene
    /// wakes, before the level manager enters the location, so <see cref="MapManager"/> reads them as the location's tiles.
    /// The scenery sits half a tile below the logical cells (<see cref="MapManager.TileVisualOffset"/>), the same
    /// convention imported maps follow, so movement, navigation and interaction rules stay the same.
    /// The main character moves by the pixel world's rules (<see cref="PixelWorldMovement"/>), with their dust, poses and
    /// sounds (<see cref="PixelWorldMovementEffects"/>), and the pixel world camera follows it.
    /// </summary>
    public sealed class PixelWorldLocation : MonoBehaviour, IEventListener<MainCharacterChangedEvent>
    {
        [Inject] private WorldMapGenerator _generator;
        [Inject] private CharacterManager _characters;
        [Inject] private InputManager _input;

        [Tooltip("Namespaced map ID other systems (routines, Lua) see for this location.")]
        [SerializeField] private string mapId = "base:generated_world";
        [SerializeField] private PixelWorldCamera pixelCamera;

        [Tooltip("Replace the generated world with the hand-made slope showcase, without trees.")]
        [SerializeField] private bool slopeShowcase;

        [Tooltip("Debug: show the terrain as 3D blocks in the Scene view, in place of the flat land there; the game view " +
                 "is unchanged. Takes effect when the location starts.")]
        [SerializeField] private bool terrainPreview;

        [Tooltip("Material the terrain preview is drawn with (PixelWorld/TerrainPreview).")]
        [SerializeField] private Material terrainPreviewMaterial;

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

        [Tooltip("Ladder sprite, one level tall, pivoted at its bottom centre.")]
        [SerializeField] private Sprite ladderSprite;

        [Tooltip("Drop shadows shown under a character in the air, pivoted at their centre, from close to the ground to high up.")]
        [SerializeField] private Sprite[] airShadows;

        [Tooltip("Translucent sprite material the air shadow and dust are drawn with.")]
        [SerializeField] private Material shadowMaterial;

        [Header("Movement effects")]
        [SerializeField] private PixelWorldEffectSettings effects = new();

        [Header("Camera dip")]
        [Tooltip("Pixels the camera dips on landing from a jump or drop (0 = none).")]
        [Min(0)] [SerializeField] private float heavyDipPixels;

        [Tooltip("Pixels the camera dips on landing from a hop in place (0 = none).")]
        [Min(0)] [SerializeField] private float lightDipPixels;

        [Header("Camera lead")]
        [Tooltip("Seconds of the character's movement the camera looks ahead in the direction it moves (0 = no lead).")]
        [Min(0)] [SerializeField] private float cameraLeadTime = 0.06f;

        [Tooltip("Most tiles the camera looks ahead.")]
        [Min(0)] [SerializeField] private float cameraLeadMax = 0.6f;

        [Tooltip("Seconds the camera takes to ease to a new lead, e.g. after turning around.")]
        [Min(0.01f)] [SerializeField] private float cameraLeadSmoothing = 0.8f;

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

        private PixelWorldGround _ground;

        private PixelWorldLook _look;
        private PixelWorldScenery _scenery;
        private GameCharacter _bound;
        private PixelWorldMovement _boundMovement;
        private PixelWorldMovementEffects _boundEffects;
        private UprightSprite _boundUpright;
        private Rigidbody2D _boundBody;

        private void Awake()
        {
            if (string.IsNullOrWhiteSpace(mapId) || !pixelCamera || !landMaterial || !groundTiles || !cliffTiles || !spriteMaterial
                || !hybridMaterial || !tree || !houseKit || !houseMaterial || !ladderSprite || airShadows == null || airShadows.Length == 0 || !shadowMaterial
)
                throw new InvalidOperationException("The pixel world location needs its map ID, camera, ground and cliff tiles, materials, tree, house kit, ladder and air shadow.");
            effects.Validate();

            Maps = slopeShowcase ? SlopeShowcase.CreateMaps(generation.width, generation.height) : _generator.Generate(generation);
            var houseLevel = PixelWorldScenery.FlattenHouseGround(Maps, house);
            var footprint = house.Footprint;
            var keepFlat = new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, footprint.height + 2);
            if (!slopeShowcase) _generator.AddLadders(Maps, generation, keepFlat);
            var northRamps = slopeShowcase ? new List<RectInt>() : _generator.AddRamps(Maps, generation, keepFlat);
            var treeTiles = slopeShowcase ? new List<Vector2Int>() : PickTreeTiles();
            Materials = slopeShowcase ? SlopeShowcase.CreateMaterials(Maps) : _generator.GenerateMaterials(Maps, generation);
            // A cobbled yard along the front of the house, and every second north ramp paved into stairs with a tile of
            // paving before and after it.
            Materials.FillTiles(new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, 1), GroundMaterial.Cobblestone);
            for (var i = 0; i < northRamps.Count; i += 2)
            {
                var ramp = northRamps[i];
                Materials.FillTiles(new RectInt(ramp.x, ramp.y - 1, ramp.width, ramp.height + 2), GroundMaterial.Cobblestone);
            }

            var origin = MapManager.TileVisualOffset;
            var occluders = new OccluderField(Maps);
            foreach (var tile in treeTiles) occluders.AddTree(tile + new Vector2(0.5f, 0.5f), treeProxy);
            occluders.AddHouse(house, houseLevel);
            _look = new PixelWorldLook(Maps, occluders, shadowPerLevel, awayTint, shadowTint, origin);

            _scenery = new PixelWorldScenery(Maps, origin, transform);
            Heights = new TerrainHeightField(Maps, generation.seed);
            var land = _scenery.CreateLand(Heights, Materials, groundTiles, cliffTiles, landMaterial);
            if (terrainPreview)
            {
                var preview = new GameObject("Terrain preview", typeof(TerrainPreview));
                preview.transform.SetParent(transform, false);
                preview.transform.position = origin;
                preview.GetComponent<TerrainPreview>().Show(Heights, Materials, terrainPreviewMaterial, land, pixelCamera);
            }
            _scenery.CreateCliffCollision(Heights);
            _ground = new PixelWorldGround(Heights, Maps.Ladders);
            // Ladders stand on the terrain at the foot of their face; only characters climb the raised ground.
            _scenery.CreateLadders(Heights, ladderSprite, spriteMaterial);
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

            // The pixel world display covers the whole screen, so the main camera draws nothing here. It stays enabled,
            // as the pointer, prompts and dialogue read Camera.main.
            _mainCamera = UnityEngine.Camera.main;
            if (!_mainCamera) throw new InvalidOperationException("The pixel world location needs a camera tagged MainCamera.");
            _mainCameraMask = _mainCamera.cullingMask;
            _mainCamera.cullingMask = 0;
        }

        private UnityEngine.Camera _mainCamera;
        private int _mainCameraMask;

        private void OnDestroy()
        {
            // The main camera outlives the location, except when the game quits.
            if (_mainCamera) _mainCamera.cullingMask = _mainCameraMask;
            Unbind();
            _look?.Dispose();
            _scenery?.Dispose();
        }

        public void OnEvent(MainCharacterChangedEvent e)
        {
            if (e.MainCharacter) Bind(e.MainCharacter);
        }

        private void Update()
        {
            if (_bound && _input.JumpPressed) _boundMovement.RequestJump();
        }

        private void LateUpdate()
        {
            var dip = Mathf.Clamp01((Time.time - _dipStart) / DipDuration);
            var dipOffset = -_dipDepth * (1 - dip) * (1 - dip);

            // Follow the character, raised by the height it stands on, so it stays on screen on ramps too. During a jump
            // or drop that height moves steadily from start to landing, so the camera neither jerks at the cliff edge
            // nor bobs with the arc. The focus is not snapped: the camera renders on whole texels and moves the image by
            // the remainder in screen pixels, so the world scrolls smoothly at any speed instead of in uneven texel
            // steps; the character, drawn on whole texels, wobbles by less than a texel instead.
            // The camera also leads a little in the direction the character moves, easing there and back so turning
            // around swings it over smoothly, so more of the way ahead is in view.
            var lead = _bound ? Vector2.ClampMagnitude(_boundBody.linearVelocity * cameraLeadTime, cameraLeadMax) : Vector2.zero;
            _cameraLead = Vector2.SmoothDamp(_cameraLead, lead, ref _cameraLeadVelocity, cameraLeadSmoothing);
            pixelCamera.Focus = _bound
                ? (Vector2)_bound.transform.position + Vector2.up * (_boundUpright.BaseHeight() + dipOffset) + _cameraLead
                : new Vector2(Maps.Width, Maps.Height) * 0.5f;
        }

        private Vector2 _cameraLead, _cameraLeadVelocity;

        /// <summary>Camera dip on landing: pixels after a jump or drop, after a hop in place, and seconds to recover.</summary>
        private const float DipDuration = 0.2f;

        /// <summary>When the camera last dipped, and how far, in tiles.</summary>
        private float _dipStart = float.NegativeInfinity, _dipDepth;

        /// <summary>Gives the main character the pixel world's movement and its effects.</summary>
        private void Bind(GameCharacter character)
        {
            if (character == _bound) return;
            Unbind();
            var movement = character.gameObject.AddComponent<PixelWorldMovement>();
            movement.Bind(_ground, Heights, spriteMaterial, airShadows, shadowMaterial);
            var characterEffects = character.gameObject.AddComponent<PixelWorldMovementEffects>();
            characterEffects.Bind(effects, Materials, _ground, shadowMaterial, transform);
            movement.Landed += OnBoundLanded;
            _bound = character;
            _boundMovement = movement;
            _boundEffects = characterEffects;
            _boundUpright = movement.Upright;
            _boundBody = character.GetComponent<Rigidbody2D>();
        }

        /// <summary>Takes the pixel world's movement and effects off the character bound last, if any.</summary>
        private void Unbind()
        {
            if (!_bound) return;
            _boundMovement.Landed -= OnBoundLanded;
            Destroy(_boundEffects);
            Destroy(_boundMovement);
            _bound = null;
        }

        /// <summary>Touching down dips the camera: deeper after a jump or drop than after a hop in place.</summary>
        private void OnBoundLanded(AirMove move)
        {
            if (move == AirMove.LadderTop) return;
            _dipStart = Time.time;
            _dipDepth = (move == AirMove.Hop ? lightDipPixels : heavyDipPixels) / PixelWorldCamera.PixelsPerUnit;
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
