using System;
using Character;
using Core.Tile;
using MoreMountains.Tools;
using UnityEngine;

namespace Core.World
{
    /// <summary>What <see cref="MovementEffects"/> plays, set on the location for every character in it.</summary>
    [Serializable]
    public sealed class MovementEffectSettings
    {
        [Tooltip("Frames of a dust puff, pivoted at their bottom centre.")]
        public Sprite[] dustFrames;

        [Tooltip("How strongly each ground material dusts up: the opacity of every puff kicked up on it (0 = none). " +
                 "Every material needs exactly one entry.")]
        public DustStrength[] dustStrengths =
        {
            new() { material = GroundMaterial.Sand, strength = 0.6f },
            new() { material = GroundMaterial.Dirt, strength = 1f },
            new() { material = GroundMaterial.Mud, strength = 0.6f },
            new() { material = GroundMaterial.Gravel, strength = 0.6f },
            new() { material = GroundMaterial.Stone, strength = 0.6f },
            new() { material = GroundMaterial.ForestFloor, strength = 0.6f },
            new() { material = GroundMaterial.Grass, strength = 0.35f },
            new() { material = GroundMaterial.Cobblestone, strength = 0.6f },
            new() { material = GroundMaterial.Rock, strength = 0 },
        };

        [Tooltip("Opacity of the small puffs under footsteps while running, before the ground's strength.")]
        [Range(0, 1)] public float footstepDust = 0.7f;

        [Tooltip("Ground materials that take fading boot prints.")]
        public GroundMaterial[] footprintSurfaces = { GroundMaterial.Sand };

        [Tooltip("Sound of the feet touching down after a jump, drop or hop in place.")]
        public AudioClip landSound;

        [Tooltip("Volume of the landing sound after a jump or drop.")]
        [Range(0, 1)] public float heavyLandVolume = 0.5f;

        [Tooltip("Volume of the landing sound after a hop in place.")]
        [Range(0, 1)] public float lightLandVolume = 0.25f;

        [Tooltip("Seconds before touchdown the landing sound is triggered, as audio starts a little after it is triggered.")]
        [Min(0)] public float landSoundLead = 0.08f;

        [Serializable]
        public struct DustStrength
        {
            public GroundMaterial material;
            [Range(0, 1)] public float strength;
        }

        /// <summary>Dust strength by ground material, from <see cref="dustStrengths"/>, once validated.</summary>
        private float[] _dustStrength;

        /// <summary>Checks the settings and prepares the dust strength lookup.</summary>
        public void Validate()
        {
            if (dustFrames == null || dustFrames.Length == 0 || !landSound)
                throw new InvalidOperationException("The movement effects need dust frames and a landing sound.");
            _dustStrength = new float[GroundMaterialMap.MaterialCount];
            Array.Fill(_dustStrength, -1);
            foreach (var entry in dustStrengths)
            {
                if (_dustStrength[(int)entry.material] >= 0)
                    throw new InvalidOperationException($"The movement effects list the dust of {entry.material} twice.");
                _dustStrength[(int)entry.material] = entry.strength;
            }
            if (Array.IndexOf(_dustStrength, -1f) >= 0)
                throw new InvalidOperationException("The movement effects need a dust strength for every ground material.");
        }

        /// <summary>How strongly the material dusts up.</summary>
        public float DustStrengthOf(GroundMaterial material) => _dustStrength[(int)material];
    }

    /// <summary>
    /// The dust, poses and sounds of a character moving by the terrain movement rules: dust when it breaks into a run, at
    /// footsteps and on skids, as strong as the ground it stands on; the jump pose in the air; and a landing animation,
    /// dust and sound on touchdown.
    /// </summary>
    public sealed class MovementEffects : MonoBehaviour
    {
        /// <summary>Seconds each frame of a dust puff shows.</summary>
        private const float DustFrameTime = 0.06f;

        /// <summary>How far behind the feet, against the running direction, a dust puff rises, in tiles.</summary>
        private const float DustBehind = 0.3f;

        /// <summary>How far south of the feet a dust puff rises at least, so the character never hides it, in tiles.</summary>
        private const float DustInFront = 0.05f;

        /// <summary>Seconds between footsteps while running at full pace: two per cycle of the run animation.</summary>
        private const float FootstepInterval = 0.375f;

        /// <summary>Speed, in tiles per second, above which turning around skids and kicks up dust.</summary>
        private const float SkidSpeed = 6f;

        /// <summary>Seconds a fast movement is remembered, so reversing within them counts as a skid.</summary>
        private const float SkidWindow = 0.3f;

        /// <summary>Dust sprayed sideways on a heavy landing: tiles beside the feet it starts, and tiles per second it
        /// drifts outwards.</summary>
        private const float ImpactDustSide = 0.35f, ImpactDustDrift = 1.5f;

        /// <summary>Animations a character lands with: kneeling after a jump or drop, crouching after a hop in place.</summary>
        private const string HeavyLanding = "Land", LightLanding = "LandLight";

        /// <summary>Pose held in the air during a jump or hop in place, until touchdown.</summary>
        private const string JumpPose = "Jumping";

        /// <summary>Base pitch of the landing sound after a jump or drop, lower and so heavier than after a hop, and
        /// how far each landing varies it either way, so repeated landings do not sound mechanical.</summary>
        private const float HeavyLandPitch = 0.92f, LandPitchVariation = 0.08f;

        private MovementEffectSettings _settings;
        private GroundMaterialMap _materials;
        private TerrainGround _ground;
        private Material _dustMaterial;
        private Transform _dustParent;
        private Sprite _sole;
        private float _footSide = 1;
        private TerrainMovement _movement;
        internal TerrainMovement Movement => _movement;
        private GameCharacter _character;
        private UrCharacterAnimator _animator;

        /// <summary>Seconds of running until the next footstep puff.</summary>
        private float _nextFootstep;

        /// <summary>The direction the character last moved fast in, and when.</summary>
        private Vector2 _fastDirection;
        private float _fastAt = float.NegativeInfinity;

        /// <summary>The character's last movement state, to notice it breaking into a run.</summary>
        private MovementState _state;

        /// <summary>Whether the current time in the air has played its landing sound yet.</summary>
        private bool _landSoundPlayed;

        /// <summary>Starts playing the effects of the character's movement; dust puffs go under the parent.</summary>
        public void Bind(MovementEffectSettings settings, GroundMaterialMap materials, TerrainGround ground,
            Material dustMaterial, Transform dustParent, Sprite sole, TerrainDefinition[] terrainDefinitions)
        {
            _settings = settings;
            _materials = materials;
            _terrainDefinitions = terrainDefinitions;
            _ground = ground;
            _dustMaterial = dustMaterial;
            _dustParent = dustParent;
            _sole = sole;
            _movement = GetComponent<TerrainMovement>();
            if (!_movement) throw new InvalidOperationException($"Character '{name}' needs its terrain movement first.");
            _character = GetComponent<GameCharacter>();
            _animator = GetComponentInChildren<UrCharacterAnimator>(true);
            if (!_animator) throw new InvalidOperationException($"Character '{name}' needs an animator to land with.");
            _movement.TookOff += OnTookOff;
            _movement.Landed += OnLanded;
            _character.OnMovementStateChanged += OnMovementStateChanged;
            _character.Footstepped += OnFootstep;
            _state = _character.MovementState;
        }

        private TerrainDefinition[] _terrainDefinitions;

        public SurfaceSound CurrentFootstepSound()
        {
            if (!_movement.OnGround) return null;
            var local = _movement.Upright.GroundPoint - MapManager.TileVisualOffset;
            var cell = Vector2Int.FloorToInt(local * GroundMaterialMap.CellsPerTile);
            if (cell.x < 0 || cell.y < 0 || cell.x >= _materials.Width || cell.y >= _materials.Height) return null;
            return _terrainDefinitions[(int)_materials.At(cell.x, cell.y)].footsteps;
        }

        private void OnDestroy()
        {
            if (!_movement) return;
            _movement.TookOff -= OnTookOff;
            _movement.Landed -= OnLanded;
            _character.OnMovementStateChanged -= OnMovementStateChanged;
            _character.Footstepped -= OnFootstep;
        }

        private void OnFootstep(Vector2 direction)
        {
            if (!_movement.OnGround || direction == Vector2.zero) return;
            var position = _movement.Upright.GroundPoint + Vector2.Perpendicular(direction) * (_footSide * 2 / LowResCamera.PixelsPerUnit);
            _footSide = -_footSide;
            var local = position - MapManager.TileVisualOffset;
            var cell = Vector2Int.FloorToInt(local * GroundMaterialMap.CellsPerTile);
            if (cell.x < 0 || cell.y < 0 || cell.x >= _materials.Width || cell.y >= _materials.Height) return;
            if (Array.IndexOf(_settings.footprintSurfaces, _materials.At(cell.x, cell.y)) < 0) return;

            var mark = new GameObject("Footprint", typeof(SpriteRenderer), typeof(Footprint));
            mark.transform.SetParent(_dustParent, false);
            mark.transform.SetPositionAndRotation(new Vector3(position.x, position.y, -_ground.GroundHeight(local) - 0.0125f),
                Quaternion.Euler(0, 0, Vector2.SignedAngle(Vector2.up, direction)));
            mark.GetComponent<Footprint>().Show(_sole, _dustMaterial);
        }

        private void LateUpdate()
        {
            // The landing sound is triggered just before touchdown, as audio starts a little after it is triggered.
            if (_movement.CurrentAirMove is { } move && move is not (AirMove.LadderTop or AirMove.PullUp) && !_landSoundPlayed
                && _movement.Upright.AirTimeLeft <= _settings.landSoundLead)
                PlayLandSound(move);
            KickUpDust();
        }

        /// <summary>A jump or hop in place holds the jump pose until touchdown.</summary>
        private void OnTookOff(AirMove move)
        {
            _landSoundPlayed = false;
            if (move is AirMove.Jump or AirMove.Hop) _animator.PlayNamedAction(JumpPose, holds: true);
        }

        /// <summary>
        /// Touching down kicks up dust at the feet and ends the jump pose. From a jump or drop the character kneels and
        /// dust sprays out to both sides; from a hop in place it crouches. The landing sound plays now at the latest.
        /// </summary>
        private void OnLanded(AirMove move)
        {
            SpawnDust(Vector2.zero);
            var heavy = move is AirMove.Jump or AirMove.Drop;
            if (heavy)
            {
                SpawnDust(Vector2.left * ImpactDustSide, Vector2.left * ImpactDustDrift);
                SpawnDust(Vector2.right * ImpactDustSide, Vector2.right * ImpactDustDrift);
            }

            _animator.EndNamedAnimation();
            if (move is AirMove.LadderTop or AirMove.PullUp) return;
            if (!_landSoundPlayed) PlayLandSound(move);
            _animator.PlayNamedAction(heavy ? HeavyLanding : LightLanding, endsOnMovement: true);
        }

        private void PlayLandSound(AirMove move)
        {
            _landSoundPlayed = true;
            var heavy = move != AirMove.Hop;
            var pitch = (heavy ? HeavyLandPitch : 1) * UnityEngine.Random.Range(1 - LandPitchVariation, 1 + LandPitchVariation);
            MMSfxEvent.Trigger(_settings.landSound, volume: heavy ? _settings.heavyLandVolume : _settings.lightLandVolume,
                pitch: pitch);
        }

        /// <summary>A character breaking into a run, from standing or walking, kicks up a puff of dust behind its feet.</summary>
        private void OnMovementStateChanged(MovementState state)
        {
            var previous = _state;
            _state = state;
            if (state != MovementState.Running || previous is not (MovementState.Idle or MovementState.Walking)) return;
            if (!_movement.OnGround) return;

            // Behind the feet against the running direction.
            SpawnDust(-_character.Controller.CurrentDirection * DustBehind);
        }

        /// <summary>
        /// Light dust while running on the ground: a small puff behind the feet at every footstep, and a puff ahead of
        /// them when turning around from a fast run, as the feet skid.
        /// </summary>
        private void KickUpDust()
        {
            if (!_movement.OnGround)
            {
                _fastAt = float.NegativeInfinity;
                return;
            }

            var velocity = _character.Controller.CurrentVelocity;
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

            if (_character.MovementState != MovementState.Running)
            {
                _nextFootstep = FootstepInterval;
                return;
            }
            _nextFootstep -= Time.deltaTime * _character.Controller.SpeedFactor;
            if (_nextFootstep > 0) return;
            _nextFootstep += FootstepInterval;
            SpawnDust(-_character.Controller.CurrentDirection * DustBehind, opacity: _settings.footstepDust);
        }

        /// <summary>
        /// A puff of dust on the ground at the character's feet, moved by the offset but never north of the feet, where
        /// the character would hide it. It is as opaque as given times the dust strength of the ground there, and not
        /// raised at all where that ground has none.
        /// </summary>
        private void SpawnDust(Vector2 offset, Vector2 drift = default, float opacity = 1)
        {
            offset.y = Mathf.Min(offset.y, -DustInFront);
            var position = _movement.Upright.GroundPoint + offset;
            var cell = Vector2Int.FloorToInt((position - MapManager.TileVisualOffset) * GroundMaterialMap.CellsPerTile);
            cell.Clamp(Vector2Int.zero, new Vector2Int(_materials.Width - 1, _materials.Height - 1));
            opacity *= _settings.DustStrengthOf(_materials.At(cell.x, cell.y));
            if (opacity <= 0) return;

            var root = new GameObject("Dust");
            root.transform.SetParent(_dustParent, false);
            root.transform.position = position;
            var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite), typeof(DustPuff));
            visual.transform.SetParent(root.transform, false);
            visual.GetComponent<SpriteRenderer>().color = new Color(1, 1, 1, opacity);
            visual.GetComponent<DustPuff>().Play(_settings.dustFrames, DustFrameTime, root, drift);
            visual.GetComponent<UprightSprite>().Bind(_ground, _dustMaterial, MapManager.TileVisualOffset);
        }
    }
}
