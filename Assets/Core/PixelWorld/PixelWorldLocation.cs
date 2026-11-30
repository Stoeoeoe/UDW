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
using MoreMountains.Tools;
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

        [Header("Dust")]
        [Tooltip("How strongly each ground material dusts up: the opacity of every puff kicked up on it (0 = none). " +
                 "Every material needs exactly one entry.")]
        [SerializeField] private DustStrength[] dustStrengths =
        {
            new() { material = GroundMaterial.Sand, strength = 0.6f },
            new() { material = GroundMaterial.Dirt, strength = 1f },
            new() { material = GroundMaterial.Mud, strength = 0.6f },
            new() { material = GroundMaterial.Gravel, strength = 0.6f },
            new() { material = GroundMaterial.Stone, strength = 0.6f },
            new() { material = GroundMaterial.ForestFloor, strength = 0.6f },
            new() { material = GroundMaterial.Grass, strength = 0.35f },
            new() { material = GroundMaterial.Cobblestone, strength = 0.6f },
        };

        [Tooltip("Opacity of the small puffs under footsteps while running, before the ground's strength.")]
        [Range(0, 1)] [SerializeField] private float footstepDust = 0.5f;

        [Serializable]
        private struct DustStrength
        {
            public GroundMaterial material;
            [Range(0, 1)] public float strength;
        }

        [Header("Landing")]
        [Tooltip("Pixels the camera dips on landing from a jump or drop (0 = none).")]
        [Min(0)] [SerializeField] private float heavyDipPixels;

        [Tooltip("Pixels the camera dips on landing from a hop in place (0 = none).")]
        [Min(0)] [SerializeField] private float lightDipPixels;

        [Tooltip("Sound of the feet touching down after a jump, drop or hop in place.")]
        [SerializeField] private AudioClip landSound;

        [Tooltip("Volume of the landing sound after a jump or drop.")]
        [Range(0, 1)] [SerializeField] private float heavyLandVolume = 0.5f;

        [Tooltip("Volume of the landing sound after a hop in place.")]
        [Range(0, 1)] [SerializeField] private float lightLandVolume = 0.25f;

        [Tooltip("Seconds before touchdown the landing sound is triggered, as audio starts a little after it is triggered.")]
        [Min(0)] [SerializeField] private float landSoundLead = 0.08f;

        [Header("Camera lead")]
        [Tooltip("Seconds of the character's movement the camera looks ahead in the direction it moves (0 = no lead).")]
        [Min(0)] [SerializeField] private float cameraLeadTime = 0.06f;

        [Tooltip("Most tiles the camera looks ahead.")]
        [Min(0)] [SerializeField] private float cameraLeadMax = 0.6f;

        [Tooltip("Seconds the camera takes to ease to a new lead, e.g. after turning around.")]
        [Min(0.01f)] [SerializeField] private float cameraLeadSmoothing = 0.8f;

        [Tooltip("Frames of the dust puff a character kicks up when it starts running, pivoted at their bottom centre.")]
        [SerializeField] private Sprite[] dustFrames;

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
        private UprightSprite _boundUpright;
        private Rigidbody2D _boundBody;

        private const string AirShadowName = "Air shadow";

        /// <summary>Seconds each frame of a dust puff shows.</summary>
        private const float DustFrameTime = 0.06f;

        /// <summary>How far behind the feet, against the running direction, a dust puff rises, in tiles.</summary>
        private const float DustBehind = 0.3f;

        /// <summary>How far south of the feet a dust puff rises at least, so the character never hides it, in tiles.</summary>
        private const float DustInFront = 0.05f;

        /// <summary>Dust strength by ground material, from <see cref="dustStrengths"/>.</summary>
        private float[] _dustStrength;

        /// <summary>Seconds between footsteps while running at full pace: two per cycle of the run animation.</summary>
        private const float FootstepInterval = 0.375f;

        /// <summary>Seconds of running until the next footstep puff.</summary>
        private float _nextFootstep;

        /// <summary>Speed, in tiles per second, above which turning around skids and kicks up dust.</summary>
        private const float SkidSpeed = 6f;

        /// <summary>Seconds a fast movement is remembered, so reversing within them counts as a skid.</summary>
        private const float SkidWindow = 0.3f;

        /// <summary>The direction the bound character last moved fast in, and when.</summary>
        private Vector2 _fastDirection;
        private float _fastAt = float.NegativeInfinity;

        /// <summary>The bound character's last movement state, to notice it breaking into a run.</summary>
        private MovementState _boundState;

        /// <summary>Whether the bound character was in the air last frame, to notice it landing.</summary>
        private bool _wasInAir;

        /// <summary>A jump: seconds in the air, how high it peaks above the take-off point, in tiles, and the share of
        /// the character's speed it keeps while flying.</summary>
        private const float JumpDuration = 0.55f, JumpApex = 1.5f, JumpMomentum = 1f;

        /// <summary>Below this speed, in tiles per second, a jump is a hop in place.</summary>
        private const float MinJumpSpeed = 0.5f;

        /// <summary>A drop down a level: seconds in the air and how high it bumps above the edge it walks off.</summary>
        private const float DropDuration = 0.35f, DropApex = 0.2f;

        /// <summary>A hop in place when there is nothing to jump onto: height in tiles and seconds.</summary>
        private const float HopHeight = 1f, HopDuration = 0.45f;

        /// <summary>The ground height under the bound character's feet in the last frame, to notice it dropping.</summary>
        private float _lastGroundHeight;

        /// <summary>Whether the bound character is in a jump that owns its movement.</summary>
        private bool _jumping;

        /// <summary>Jump buffer: seconds a jump pressed too early, still in the air, is kept until it can happen.</summary>
        private const float JumpBuffer = 0.15f;

        /// <summary>Coyote time: seconds after walking off a cliff edge in which a jump still takes off from the edge.</summary>
        private const float CoyoteTime = 0.1f;

        /// <summary>When jump was last pressed and not yet used.</summary>
        private float _jumpPressedAt = float.NegativeInfinity;

        /// <summary>When the bound character last walked off a cliff edge, and the height of that edge.</summary>
        private float _droppedAt = float.NegativeInfinity, _dropFrom;

        /// <summary>The ladder whose rail the bound character is on, if any.</summary>
        private Vector2Int? _ladder;

        /// <summary>Where the bound character's feet were the last time it was steered, in map coordinates.</summary>
        private Vector2 _lastFeet;

        /// <summary>The hop a character makes on climbing over the top of a ladder: height in tiles, seconds.</summary>
        private const float TopHopHeight = 0.25f, TopHopDuration = 0.25f;

        private void Awake()
        {
            if (string.IsNullOrWhiteSpace(mapId) || !pixelCamera || !landMaterial || !groundTiles || !cliffTiles || !spriteMaterial
                || !hybridMaterial || !tree || !houseKit || !houseMaterial || !ladderSprite || airShadows == null || airShadows.Length == 0 || !shadowMaterial
                || dustFrames == null || dustFrames.Length == 0 || !landSound)
                throw new InvalidOperationException("The pixel world location needs its map ID, camera, ground and cliff tiles, materials, tree, house kit, ladder, air shadow, dust and landing sound.");

            _dustStrength = new float[GroundMaterialMap.MaterialCount];
            Array.Fill(_dustStrength, -1);
            foreach (var entry in dustStrengths)
            {
                if (_dustStrength[(int)entry.material] >= 0)
                    throw new InvalidOperationException($"The pixel world location lists the dust of {entry.material} twice.");
                _dustStrength[(int)entry.material] = entry.strength;
            }
            if (Array.IndexOf(_dustStrength, -1f) >= 0)
                throw new InvalidOperationException("The pixel world location needs a dust strength for every ground material.");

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
            if (_bound) _bound.OnMovementStateChanged -= OnBoundMovementStateChanged;
            _look?.Dispose();
            _scenery?.Dispose();
        }

        public void OnEvent(MainCharacterChangedEvent e)
        {
            if (e.MainCharacter) Bind(e.MainCharacter);
        }

        private void Update()
        {
            if (!_bound) return;
            if (_input.JumpPressed) _jumpPressedAt = Time.time;
            if (Time.time - _jumpPressedAt <= JumpBuffer && Jump()) _jumpPressedAt = float.NegativeInfinity;
        }

        private void LateUpdate()
        {
            // Walking off a cliff one level high drops the character down along a short arc.
            if (_bound)
            {
                var groundHeight = _ground.GroundHeight(_boundUpright.GroundPoint - MapManager.TileVisualOffset);
                if (!_jumping && _lastGroundHeight - groundHeight > 0.5f)
                {
                    _boundUpright.Leap(_lastGroundHeight, groundHeight, DropApex, DropDuration);
                    _landing = HeavyLanding;
                    _droppedAt = Time.time;
                    _dropFrom = _lastGroundHeight;
                }
                _lastGroundHeight = groundHeight;

                // Landing from a jump, drop or hop kicks up dust at the feet, and from a jump, drop or hop in place
                // the character lands with a brief crouch while the camera dips.
                var inAir = _boundUpright.InAir;
                // The landing sound is triggered just before touchdown, or at touchdown at the latest.
                if (_landing != null && !_landSoundPlayed && (inAir ? _boundUpright.AirTimeLeft <= landSoundLead : _wasInAir))
                {
                    PlayLandSound(_landing == HeavyLanding);
                    _landSoundPlayed = true;
                }
                if (!inAir) _landSoundPlayed = false;
                if (_wasInAir && !inAir)
                {
                    SpawnDust(Vector2.zero);
                    // A heavy landing also sprays dust out to both sides.
                    if (_landing == HeavyLanding)
                    {
                        SpawnDust(Vector2.left * ImpactDustSide, Vector2.left * ImpactDustDrift);
                        SpawnDust(Vector2.right * ImpactDustSide, Vector2.right * ImpactDustDrift);
                    }

                    // Touching down ends the jump pose.
                    _boundAnimator.EndNamedAnimation();
                    if (_landing != null)
                    {
                        _boundAnimator.PlayNamedAction(_landing, endsOnMovement: true);
                        _dipStart = Time.time;
                        _dipDepth = (_landing == HeavyLanding ? heavyDipPixels : lightDipPixels) / PixelWorldCamera.PixelsPerUnit;
                        _landing = null;
                    }
                }
                _wasInAir = inAir;
                KickUpDust(inAir);
            }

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

        /// <summary>Animations a character lands with: kneeling after a jump or drop, crouching after a hop in place.</summary>
        private const string HeavyLanding = "Land", LightLanding = "LandLight";

        /// <summary>Pose held in the air during a jump or hop in place, until touchdown.</summary>
        private const string JumpPose = "Jumping";

        /// <summary>The landing animation the bound character's current time in the air ends with, if any.</summary>
        private string _landing;

        /// <summary>Base pitch of the landing sound after a jump or drop, lower and so heavier than after a hop, and
        /// how far each landing varies it either way, so repeated landings do not sound mechanical.</summary>
        private const float HeavyLandPitch = 0.92f, LandPitchVariation = 0.08f;

        /// <summary>Whether the current time in the air has played its landing sound yet.</summary>
        private bool _landSoundPlayed;

        private void PlayLandSound(bool heavy)
        {
            var pitch = (heavy ? HeavyLandPitch : 1) * UnityEngine.Random.Range(1 - LandPitchVariation, 1 + LandPitchVariation);
            MMSfxEvent.Trigger(landSound, volume: heavy ? heavyLandVolume : lightLandVolume, pitch: pitch);
        }

        /// <summary>Camera dip on landing: pixels after a jump or drop, after a hop in place, and seconds to recover.</summary>
        private const float DipDuration = 0.2f;

        /// <summary>Dust sprayed sideways on a heavy landing: tiles beside the feet it starts, and tiles per second it
        /// drifts outwards.</summary>
        private const float ImpactDustSide = 0.35f, ImpactDustDrift = 1.5f;

        /// <summary>When the camera last dipped, and how far, in tiles.</summary>
        private float _dipStart = float.NegativeInfinity, _dipDepth;

        private UrCharacterAnimator _boundAnimator;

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
            upright.Bind(_ground, spriteMaterial, MapManager.TileVisualOffset);
            var shadow = character.transform.Find(AirShadowName)?.GetComponent<SpriteRenderer>();
            if (!shadow)
            {
                shadow = new GameObject(AirShadowName, typeof(SpriteRenderer)).GetComponent<SpriteRenderer>();
                shadow.transform.SetParent(character.transform, false);
                shadow.sharedMaterial = shadowMaterial;
            }

            upright.SetAirShadow(shadow, airShadows);
            // Steering runs in the physics step, so the ground point follows the body, which leads the transform.
            character.Controller.Steer = velocity =>
                Steer(_boundBody.position + upright.GroundPoint - (Vector2)_bound.transform.position, velocity);
            // Jumps fly over one-level cliffs and ladders climb through them; otherwise the character stops at them.
            character.Controller.Constrain = velocity => _jumping || _ladder != null
                ? velocity
                : BlockClimbs(_boundBody.position + upright.GroundPoint - (Vector2)_bound.transform.position
                              - MapManager.TileVisualOffset, velocity);
            if (_ladder != null) _bound.Orientation.Unlock(this);
            if (_bound) _bound.OnMovementStateChanged -= OnBoundMovementStateChanged;
            character.OnMovementStateChanged += OnBoundMovementStateChanged;
            _boundState = character.MovementState;
            _bound = character;
            _boundUpright = upright;
            _boundAnimator = character.GetComponentInChildren<UrCharacterAnimator>(true);
            if (!_boundAnimator) throw new InvalidOperationException($"Character '{character.name}' needs an animator to land with.");
            _landing = null;
            _boundBody = character.GetComponent<Rigidbody2D>();
            _ladder = null;
            _lastGroundHeight = _ground.GroundHeight(upright.GroundPoint - MapManager.TileVisualOffset);
        }

        /// <summary>A character breaking into a run, from standing or walking, kicks up a puff of dust behind its feet.</summary>
        private void OnBoundMovementStateChanged(MovementState state)
        {
            var previous = _boundState;
            _boundState = state;
            if (state != MovementState.Running || previous is not (MovementState.Idle or MovementState.Walking)) return;
            if (_ladder != null || _jumping || _boundUpright.InAir) return;

            // Behind the feet against the running direction.
            SpawnDust(-_bound.Controller.CurrentDirection * DustBehind);
        }

        /// <summary>
        /// Light dust while running on the ground: a small puff behind the feet at every footstep, and a puff ahead of
        /// them when turning around from a fast run, as the feet skid.
        /// </summary>
        private void KickUpDust(bool inAir)
        {
            if (inAir || _jumping || _ladder != null)
            {
                _fastAt = float.NegativeInfinity;
                return;
            }

            var velocity = _boundBody.linearVelocity;
            var speed = velocity.magnitude;
            if (Time.time - _fastAt <= SkidWindow && speed > 1 && Vector2.Dot(velocity, _fastDirection) < 0)
            {
                SpawnDust(_fastDirection * DustBehind);
                _fastAt = float.NegativeInfinity;
            }
            if (speed > SkidSpeed)
            {
                _fastDirection = velocity / speed;
                _fastAt = Time.time;
            }

            if (_bound.MovementState != MovementState.Running)
            {
                _nextFootstep = FootstepInterval;
                return;
            }
            _nextFootstep -= Time.deltaTime * _bound.Controller.SpeedFactor;
            if (_nextFootstep > 0) return;
            _nextFootstep += FootstepInterval;
            SpawnDust(-_bound.Controller.CurrentDirection * DustBehind, opacity: footstepDust);
        }

        /// <summary>
        /// A puff of dust on the ground at the bound character's feet, moved by the offset but never north of the feet,
        /// where the character would hide it. It is as opaque as given times the dust strength of the ground there, and
        /// not raised at all where that ground has none.
        /// </summary>
        private void SpawnDust(Vector2 offset, Vector2 drift = default, float opacity = 1)
        {
            offset.y = Mathf.Min(offset.y, -DustInFront);
            var position = _boundUpright.GroundPoint + offset;
            var cell = Vector2Int.FloorToInt((position - MapManager.TileVisualOffset) * GroundMaterialMap.CellsPerTile);
            cell.Clamp(Vector2Int.zero, new Vector2Int(Materials.Width - 1, Materials.Height - 1));
            opacity *= _dustStrength[(int)Materials.At(cell.x, cell.y)];
            if (opacity <= 0) return;

            var root = new GameObject("Dust");
            root.transform.SetParent(transform, false);
            root.transform.position = position;
            var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite), typeof(DustPuff));
            visual.transform.SetParent(root.transform, false);
            visual.GetComponent<SpriteRenderer>().color = new Color(1, 1, 1, opacity);
            visual.GetComponent<DustPuff>().Play(dustFrames, DustFrameTime, root, drift);
            visual.GetComponent<UprightSprite>().Bind(_ground, shadowMaterial, MapManager.TileVisualOffset);
        }

        /// <summary>
        /// Jumps with the character's momentum: it flies on in the direction it moves, at <see cref="JumpMomentum"/> of
        /// its speed, for <see cref="JumpDuration"/>, so running jumps further than walking. The path is swept with its
        /// collider and the jump stops short of anything solid; cliffs one level high, which steering stops it walking
        /// up, have no collider and are passed in the air, where steering is off. It lands on the ground where it ends up, which may be up to one level higher. Standing still,
        /// on a ladder, or with only higher ground ahead, it hops in place. Just after walking off a cliff edge (coyote
        /// time) it still jumps, from the edge's height.
        /// </summary>
        /// <returns>Whether it jumped or hopped; not while something else (a cutscene) drives the character, nor in the
        /// air already.</returns>
        private bool Jump()
        {
            var coyote = Time.time - _droppedAt <= CoyoteTime;
            if (_jumping || (_boundUpright.InAir && !coyote) || _bound.Controller.IsMovementOwned) return false;
            var velocity = _boundBody.linearVelocity;
            if (_ladder != null || velocity.magnitude < MinJumpSpeed) return HopInPlace(coyote);

            var direction = velocity.normalized;
            var distance = velocity.magnitude * JumpMomentum * JumpDuration;
            var hits = new RaycastHit2D[16];
            var count = _boundBody.Cast(direction, hits, distance);
            for (var i = 0; i < count; i++)
            {
                if (hits[i].collider.isTrigger) continue;
                distance = Mathf.Min(distance, Mathf.Max(0, hits[i].distance - 0.02f));
            }

            var feet = _boundUpright.GroundPoint - MapManager.TileVisualOffset;
            var from = coyote ? _dropFrom : _ground.GroundHeight(feet);
            var to = _ground.GroundHeight(feet + direction * distance);
            if (to - from > 1.5f) return HopInPlace(coyote);

            _droppedAt = float.NegativeInfinity;
            StartCoroutine(JumpRoutine(direction, distance / JumpDuration, from, to));
            return true;
        }

        /// <summary>Hops in place, unless already dropping off an edge, where a hop would start from the lower ground.</summary>
        private bool HopInPlace(bool dropping)
        {
            if (dropping) return false;
            _boundUpright.Hop(HopHeight, HopDuration);
            _boundAnimator.PlayNamedAction(JumpPose, holds: true);
            _landing = LightLanding;
            return true;
        }

        private System.Collections.IEnumerator JumpRoutine(Vector2 direction, float speed, float from, float to)
        {
            _jumping = true;
            var controller = _bound.Controller;
            controller.ClaimMovement(this);
            controller.SetOwnedMovementInput(this, direction, speed, immediateAcceleration: true);
            _boundUpright.Leap(from, to, JumpApex, JumpDuration);
            _boundAnimator.PlayNamedAction(JumpPose, holds: true);
            _landing = HeavyLanding;
            yield return new WaitForSeconds(JumpDuration);
            // Landing hands control back at full speed, so a character still running carries on without slowing.
            controller.ReleaseMovement(this, keepVelocity: true);
            _lastGroundHeight = _ground.GroundHeight(_boundUpright.GroundPoint - MapManager.TileVisualOffset);
            _jumping = false;
        }

        /// <summary>Tiles below a ladder's face where its rail starts: the climbing zone and the step up to it.</summary>
        private const float RailBelow = PixelWorldGround.ClimbDepth + 0.4f;

        /// <summary>Tiles above a ladder's face where its rail ends, on top of the cliff.</summary>
        private const float RailAbove = 0.6f;

        /// <summary>
        /// A character walking at a ladder (up from below the face, down from above it) gets on its rail: it is pinned
        /// to the ladder's centre, so its collider fits the opening, and moves only up or down until it leaves the rail
        /// at either end. Climbing rises one level per <see cref="PixelWorldGround.ClimbDepth"/> tiles, so the speed
        /// keeps the on-screen speed steady as on ramps. Off the rail the speed follows <see cref="SlopeSpeedScale"/>.
        /// </summary>
        private Vector2 Steer(Vector2 groundPoint, Vector2 velocity)
        {
            // A jump flies straight to its landing.
            if (_jumping) return velocity;
            var feet = groundPoint - MapManager.TileVisualOffset;
            if (_ladder == null && Mathf.Abs(velocity.y) > Mathf.Abs(velocity.x)
                                && _ground.TryLadder(feet, RailBelow, RailAbove, out var reached))
            {
                var top = reached.y + 1;
                if (velocity.y > 0 ? feet.y < top : feet.y >= top)
                {
                    _ladder = reached;
                    _lastFeet = feet;
                    // On a ladder the character faces the cliff, climbing up or down.
                    _bound.Orientation.Lock(this, Vector2.up);
                }
            }

            if (_ladder is { } ladder)
            {
                if (_ground.TryLadder(feet, RailBelow, RailAbove, out var still) && still == ladder)
                {
                    // Climbing over the top edge, the character hops onto the ground above.
                    var top = ladder.y + 1;
                    if (_lastFeet.y < top && feet.y >= top && velocity.y > 0)
                    {
                        _boundUpright.Hop(TopHopHeight, TopHopDuration);
                        _landing = null;
                    }
                    _lastFeet = feet;
                    _boundBody.position += new Vector2(ladder.x + 0.5f - feet.x, 0);
                    var vertical = Mathf.Abs(velocity.y) < 0.01f ? 0 : Mathf.Sign(velocity.y) * velocity.magnitude;
                    if (_ground.TryClimbZone(feet, out _)) vertical /= 1 + 1 / PixelWorldGround.ClimbDepth;
                    return new Vector2(0, vertical);
                }

                _ladder = null;
                _bound.Orientation.Unlock(this);
            }

            return velocity * SlopeSpeedScale(groundPoint, velocity.normalized);
        }

        /// <summary>Points sampled along each side of a character's collider to find higher ground ahead.</summary>
        private const int ClimbProbes = 5;

        /// <summary>Points sampled along the next physics step, so running fast cannot skip a thin corner of a cliff.</summary>
        private const int ClimbSweep = 2;

        /// <summary>
        /// Stops a character walking up a cliff one level high, which has no collider so that characters can drop down
        /// it. Applied to its actual velocity every physics step (<see cref="Controller2D.Constrain"/>), so momentum
        /// cannot carry it in: each axis of the movement is dropped when its feet, or the side of the character's
        /// collider leading along it, would climb onto ground more than half a level above its feet anywhere along the
        /// next physics step (swept, so a fast run cannot skip a thin corner), so it slides along the cliff as along a
        /// wall and stops where a collider would. A diagonal step that climbs a corner although each axis alone does
        /// not keeps only its main axis. Ground the collider already lies over does not hold it back, so a character
        /// that has just dropped off a diagonal edge can always walk on. Moving onto lower ground is never stopped.
        /// </summary>
        private Vector2 BlockClimbs(Vector2 feet, Vector2 velocity)
        {
            var box = _bound.GetComponent<BoxCollider2D>();
            var centre = _boundBody.position + box.offset - MapManager.TileVisualOffset;
            var half = box.size * 0.5f;
            var limit = _ground.GroundHeight(feet) + 0.5f;
            var step = velocity * Time.fixedDeltaTime;
            var blockX = step.x != 0 && Climbs(Vector2.zero, new Vector2(step.x, 0));
            var blockY = step.y != 0 && Climbs(Vector2.zero, new Vector2(0, step.y));
            // Each axis alone may be clear while the diagonal step between them climbs a corner of the cliff: then the
            // character keeps only its main axis and slides along the edge.
            if (!blockX && !blockY && step.x != 0 && step.y != 0 && Climbs(Vector2.zero, step))
            {
                if (Mathf.Abs(step.x) >= Mathf.Abs(step.y)) blockY = true;
                else blockX = true;
            }

            // Walking straight into a corner of the cliff, slip sideways around it as Controller2D does at walls.
            var speed = velocity.magnitude;
            var straightX = Mathf.Abs(velocity.y) <= 0.1f * Mathf.Abs(velocity.x);
            var straightY = Mathf.Abs(velocity.x) <= 0.1f * Mathf.Abs(velocity.y);
            if ((blockX && straightX) || (blockY && straightY))
            {
                var forward = blockX ? new Vector2(step.x, 0) : new Vector2(0, step.y);
                var side = blockX ? Vector2.up : Vector2.right;
                for (var shift = CornerStep; shift <= CornerForgiveness + 0.0001f; shift += CornerStep)
                foreach (var sign in new[] { 1f, -1f })
                {
                    var offset = side * (sign * shift);
                    // The slip moves a whole step sideways, which may be further than the shift that clears the corner.
                    var slip = side * (sign * Mathf.Max(shift, speed * Time.fixedDeltaTime));
                    if (Climbs(Vector2.zero, slip) || Climbs(offset, forward)) continue;
                    return side * (sign * speed);
                }
            }

            if (blockX) velocity.x = 0;
            if (blockY) velocity.y = 0;
            return velocity;

            // Whether the move, with the collider shifted by the offset, would climb ground too high anywhere along it:
            // the feet, and points along the collider's leading side, swept along the move. A point only climbs where
            // the move takes it higher; ground the collider already lies over, e.g. just after dropping off a diagonal
            // edge, does not hold it back.
            bool Climbs(Vector2 offset, Vector2 move)
            {
                var direction = move.normalized;
                var middle = centre + offset + Vector2.Scale(direction, half);
                var spread = new Vector2(Mathf.Abs(direction.y) * half.x, Mathf.Abs(direction.x) * half.y);
                for (var i = 0; i <= ClimbProbes; i++)
                {
                    var start = i == ClimbProbes ? feet + offset : middle + spread * Mathf.Lerp(-0.98f, 0.98f, i / (ClimbProbes - 1f));
                    var from = _ground.GroundHeight(start);
                    for (var s = 1; s <= ClimbSweep; s++)
                    {
                        var to = _ground.GroundHeight(start + move * ((float)s / ClimbSweep));
                        if (to > limit && to > from + 0.01f) return true;
                    }
                }

                return false;
            }
        }

        /// <summary>Tiles a character may be nudged sideways to slip around a corner of a cliff it walks into straight on.</summary>
        private const float CornerForgiveness = 0.3f;

        /// <summary>Tiles between the sideways shifts tried when slipping around a corner: one pixel.</summary>
        private const float CornerStep = 1f / 16;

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
