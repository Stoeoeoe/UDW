using Core.Tile;
using Core.Tile.Vulcanus;
using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    public sealed partial class TerrainMovement
    {
        private const float CharacterHeight = 1.5f;
        private const float GroundClearance = 0.035f;
        private const float LadderExitDistance = 0.25f;
        private const float PullUpReach = 0.9f;
        private const float PullUpMinDrop = 0.02f;
        private const float PullUpHorizTolerance = 0.25f;
        private const float PullUpMinFacingDot = 0.25f;
        private const float PullUpDuration = 0.18f;

        /// <summary>Tiles below its last footing at which a character drops, so brushing a cliff's rim is no fall.</summary>
        private const float DropDepth = 0.1f;
        private TerrainBody3D _physicalBody;
        private CapsuleCollider _physicalCapsule;
        private MeshCollider _physicalTerrain;
        private Bounds _physicalBounds;
        private IReadOnlyList<BoxCollider> _flatFloors;
        private Vector2 _physicalFeetOffset;
        private bool _previousBodySimulation;
        private float _verticalSpeed;
        private float _gravity;
        private float _lastSupportedAt;
        private float _lastSupportedHeight;
        private bool _jumpsAtWall;
        private bool _pressedAtWall;
        private float _ladderProgress;
        private float _ladderInput;
        private bool _pullingUp;
        private float _pullUpElapsed;
        private Vector3 _pullUpStart;
        private Vector3 _pullUpEnd;
        private bool _cinematicPassThrough;

        internal bool HasPhysicalBody => _physicalBody != null;
        internal CapsuleCollider PhysicalCapsule => _physicalCapsule;
        internal bool UsesFlatGround => _flatFloors != null;
        internal Vector2 GroundPoint => (Vector2)transform.position + _physicalFeetOffset;

        internal bool OverlapsFootprint(Collider2D footprint)
        {
            var feet = (Vector2)_physicalBody.Position;
            return (footprint.ClosestPoint(feet) - feet).sqrMagnitude <= _physicalCapsule.radius * _physicalCapsule.radius;
        }

        internal bool TryGetPickupReach(Vector2 worldPoint, float radius, out Vector2 target, out float distance)
        {
            var feet = _physicalBody.Position;
            target = feet;
            distance = 0;
            if ((worldPoint - target).sqrMagnitude > radius * radius) return false;
            if (!TryGetNearbyGround(worldPoint, out var point)) return false;
            distance = Vector3.Distance(feet, point);
            return distance <= radius && HasClearGroundReach(point);
        }

        internal bool CanReachInteraction(Vector2 worldPoint) =>
            TryGetNearbyGround(worldPoint, out var point) && HasClearGroundReach(point);

        internal bool CanReachCharacter(TerrainMovement other) =>
            Mathf.Abs(_physicalBody.Position.z - other._physicalBody.Position.z) <= 0.5f &&
            HasClearGroundReach(other._physicalBody.Position);

        private bool TryGetNearbyGround(Vector2 worldPoint, out Vector3 point)
        {
            float height = HeightAt(worldPoint);
            point = new Vector3(worldPoint.x, worldPoint.y, -height);
            return float.IsFinite(height) && Mathf.Abs(_physicalBody.Position.z - point.z) <= 0.5f;
        }

        private bool HasClearGroundReach(Vector3 point)
        {
            // Cast above the ground so intervening cliffs or obstacles block reach.
            var lift = Vector3.back * 0.15f;
            return _physicalBody.HasClearReach(_physicalBody.Position + lift, point + lift);
        }

        private float HeightAt(Vector2 worldPoint)
        {
            if (UsesFlatGround)
            {
                foreach (var floor in _flatFloors)
                {
                    if (!floor.gameObject.activeInHierarchy) continue;
                    var bounds = floor.bounds;
                    var start = new Vector3(worldPoint.x, worldPoint.y, bounds.min.z - 1);
                    if (floor.Raycast(new Ray(start, Vector3.forward), out var surface, 2)) return -surface.point.z;
                }
                return float.NegativeInfinity;
            }
            // The island's smoothed lip crosses the old height-field cells. Reach and placement
            // must read the same ground that stops the capsule.
            var from = new Vector3(worldPoint.x, worldPoint.y, _physicalBounds.min.z - 1);
            return _physicalTerrain.Raycast(new Ray(from, Vector3.forward), out var hit, _physicalBounds.size.z + 2)
                ? -hit.point.z : float.NegativeInfinity;
        }

        internal bool BlocksNavigationAt(Vector2 feet) =>
            !_physicalBody.TryFindSupport(feet, HeightAt(feet), out var support, out _) ||
            _physicalBody.OverlappingObstacles(support).Length != 0;

        internal bool HasClearWalk(Vector2 destinationFeet, out string obstruction) =>
            HasClearWalk(_physicalBody.Position, destinationFeet, out obstruction);

        internal bool HasClearWalkBetween(Vector2 startFeet, Vector2 destinationFeet) =>
            _physicalBody.TryFindSupport(startFeet, HeightAt(startFeet), out var support, out _) &&
            HasClearWalk(support, destinationFeet, out _);

        private bool HasClearWalk(Vector3 support, Vector2 destinationFeet, out string obstruction)
        {
            // Follow the ramp as the walking body does. A single straight 3D cast would cut through the ramp.
            const float sampleDistance = 0.125f;
            const float maxRise = 0.22f;
            var start = (Vector2)support;
            int steps = Mathf.CeilToInt(Vector2.Distance(start, destinationFeet) / sampleDistance);
            for (int i = 1; i <= steps; i++)
            {
                var feet = Vector2.Lerp(start, destinationFeet, (float)i / steps);
                if (!_physicalBody.TryFindSupport(feet, HeightAt(feet), out var next, out _) ||
                    Mathf.Abs(next.z - support.z) > maxRise)
                {
                    obstruction = $"No continuous terrain support at {feet:F3}.";
                    return false;
                }
                if (_physicalBody.IsObstructed(support, next, out var hit))
                {
                    obstruction = $"'{hit.collider.name}' blocks the terrain walk at {hit.point:F3}.";
                    return false;
                }
                support = next;
            }
            obstruction = null;
            return true;
        }

        internal void SetCinematicPassThrough(bool active) => _cinematicPassThrough = active;

        internal Collider[] PhysicalObstacleOverlaps() => _physicalBody.OverlappingObstacles(_physicalBody.Position);

        private static float JumpGravity(float apex, float duration) => 8 * apex / (duration * duration);

        private void BindPhysicalMovement(MeshCollider terrainCollision)
        {
            _physicalTerrain = terrainCollision;
            Physics.SyncTransforms();
            _physicalBounds = terrainCollision.bounds;
            CreatePhysicalBody(Upright.GroundPoint - (Vector2)transform.position, terrainCollision.gameObject.layer);
        }

        internal void BindFlatGround(VulcanusImportedMap map)
        {
            ReadCharacterBody();
            _flatFloors = map.FloorSupport;
            int layer = LayerMask.NameToLayer("Obstacles");
            if (layer < 0 || _flatFloors.Count == 0)
                throw new InvalidOperationException($"Flat map '{map.MapId}' requires baked floor support on the Obstacles layer.");
            // Keep the center of the old walking footprint under the same part of the sprite.
            CreatePhysicalBody(transform.TransformVector(_box.offset), layer);
        }

        private void CreatePhysicalBody(Vector2 offset, int layer)
        {
            _physicalFeetOffset = offset;
            var child = new GameObject("Terrain character capsule", typeof(CapsuleCollider));
            child.layer = LayerMask.NameToLayer("Characters");
            child.transform.SetParent(transform, false);
            _physicalCapsule = child.GetComponent<CapsuleCollider>();
            _physicalCapsule.direction = 2;
            _physicalCapsule.radius = Mathf.Min(_box.size.x, _box.size.y) / 2;
            _physicalCapsule.height = CharacterHeight;
            _physicalCapsule.center = new Vector3(0, 0, -CharacterHeight / 2);
            _physicalBody = new TerrainBody3D(transform, _physicalCapsule, offset, 1 << layer);
            RefreshPhysicalSupport();
            _previousBodySimulation = _body.simulated;
            _body.simulated = false;
            _character.Controller.Steer = TargetOnPhysicalGround;
            _character.Controller.MoveOnTerrain = MovePhysicalBody;
        }

        internal void UnbindPhysicalMovement()
        {
            if (_physicalBody == null) return;
            enabled = false;
            if (_ladder != null)
            {
                _character.Orientation.Unlock(this);
                _ladder = null;
            }
            if (_pullingUp) CancelPullUp();
            if (_jumping) EndPhysicalJump();
            _character.Controller.MoveOnTerrain = null;
            _character.Controller.Steer = null;
            _physicalBody.RestorePhysicsPosition();
            _body.position = transform.position;
            _body.simulated = _previousBodySimulation;
            _physicalCapsule.enabled = false;
            Destroy(_physicalCapsule.gameObject);
            if (!UsesFlatGround) Upright.ClearResolvedPose();
            _physicalBody = null;
        }

        internal void RefreshPhysicalSupport()
        {
            if (_physicalBody == null) return;
            if (_pullingUp) CancelPullUp();
            if (_jumping) EndPhysicalJump();
            if (_ladder != null)
            {
                _character.Orientation.Unlock(this);
                _ladder = null;
            }

            Physics.SyncTransforms();
            var feet = GroundPoint;
            _physicalBody.PlaceOnGround(feet, HeightAt(feet));
            _character.Controller.Stop();
            _verticalSpeed = 0;
            _pressedAtWall = false;
            _gravity = JumpGravity(JumpApex, JumpDuration);
            _lastSupportedAt = Time.fixedTime;
            _lastSupportedHeight = -_physicalBody.Position.z;
            CurrentAirMove = null;
            if (!UsesFlatGround) UpdatePhysicalPose(_physicalBody.Position);
        }

        private bool BeginPhysicalJump()
        {
            if (_jumping || _pullingUp || _ladder != null || _character.Controller.IsMovementOwned ||
                (!_physicalBody.IsGrounded && Time.fixedTime - _lastSupportedAt > CoyoteTime)) return false;

            // Pressed against a wall the character stands still or slides along it; it jumps the way it pushes, to get over
            // a low cliff's lip.
            _jumpsAtWall = _pressedAtWall || PlanarVelocity.magnitude < MinJumpSpeed;
            var velocity = _jumpsAtWall ? _character.Controller.InputVelocity : PlanarVelocity;
            var hop = velocity.magnitude < MinJumpSpeed;
            var apex = hop ? HopHeight : JumpApex;
            var duration = hop ? HopDuration : JumpDuration;
            _gravity = JumpGravity(apex, duration);
            _verticalSpeed = 4 * apex / duration;
            _jumping = true;
            _character.Controller.ClaimMovement(this);
            _character.Controller.SetOwnedMovementInput(this, hop ? Vector2.zero : velocity.normalized,
                hop ? 0 : velocity.magnitude * JumpMomentum, immediateAcceleration: true);
            TakeOff(hop ? AirMove.Hop : AirMove.Jump);
            return true;
        }

        private void EndPhysicalJump()
        {
            _character.Controller.ReleaseMovement(this, keepVelocity: true);
            _jumping = false;
        }

        private Vector2 TargetOnPhysicalGround(Vector2 target)
        {
            if (UsesFlatGround) return target;
            if (_ladder != null)
            {
                _ladderInput = Mathf.Abs(target.y) > Mathf.Abs(target.x) ? target.y : 0;
                return Vector2.up * _ladderInput;
            }
            if (target == Vector2.zero || !_physicalBody.IsGrounded || _jumping) return target;
            return target * SlopeSpeedScale(_physicalBody.Position, target.normalized);
        }

        private Vector2 MovePhysicalBody(Vector2 velocity)
        {
            _physicalBody.RestorePhysicsPosition();
            float dt = Time.fixedDeltaTime;
            if (_cinematicPassThrough)
            {
                var feet = (Vector2)_physicalBody.Position + velocity * dt;
                _physicalBody.FollowCinematicGround(feet, HeightAt(feet));
                return velocity;
            }
            if (UsesFlatGround && !float.IsFinite(HeightAt(_physicalBody.Position + (Vector3)(velocity * dt))))
                velocity = Vector2.zero;
            if (_pullingUp) return MovePullUp(dt);
            if (!UsesFlatGround && !_jumping && _ladder == null) TryMountPhysicalLadder(velocity);
            if (_ladder is { } ladder) return MoveOnPhysicalLadder(ladder, dt);

            bool followGround = _physicalBody.IsGrounded && _verticalSpeed <= 0;
            float rise = _verticalSpeed * dt - _gravity * dt * dt / 2;
            var actual = _physicalBody.Move(new Vector3(velocity.x * dt, velocity.y * dt, -rise), dt, followGround,
                out var velocityAfterWall);
            _pressedAtWall = (velocityAfterWall - velocity).sqrMagnitude > 0.0001f;
            _verticalSpeed -= _gravity * dt;
            if (_physicalBody.HitCeiling) _verticalSpeed = Mathf.Min(0, _verticalSpeed);
            if (_physicalBody.IsGrounded)
            {
                _verticalSpeed = 0;
                _lastSupportedAt = Time.fixedTime;
                _lastSupportedHeight = -_physicalBody.Position.z;
                if (_jumping) EndPhysicalJump();
                if (CurrentAirMove is { } move)
                {
                    CurrentAirMove = null;
                    Landed?.Invoke(move);
                }
            }
            else if (!UsesFlatGround && _jumping && (_pressedAtWall || _jumpsAtWall) && TryBeginPullUp(velocity))
                return MovePullUp(dt);
            else if (CurrentAirMove == null)
            {
                if (_lastSupportedHeight + _physicalBody.Position.z > DropDepth) TakeOff(AirMove.Drop);
            }
            else if (_jumping && !(_jumpsAtWall && _verticalSpeed > 0) && (velocityAfterWall - velocity).sqrMagnitude > 0.0001f)
                _character.Controller.SetOwnedMovementInput(this, velocityAfterWall, velocityAfterWall.magnitude, immediateAcceleration: true);
            return actual;
        }

        private void CancelPullUp()
        {
            _pullingUp = false;
            _character.Orientation.Unlock(this);
            _character.Controller.ReleaseMovement(this, keepVelocity: false);
        }

        private bool TryBeginPullUp(Vector2 velocity)
        {
            var cliffLines = _ground?.CliffLines;
            if (cliffLines == null || cliffLines.Count == 0) return false;

            var input = _character.Controller.InputVelocity;
            var intent = input.sqrMagnitude > 0.01f ? input.normalized : velocity.sqrMagnitude > 0.01f ? velocity.normalized : Vector2.zero;
            if (intent == Vector2.zero) return false;

            var feetWorld = _physicalBody.Position;
            var feetMap = (Vector2)feetWorld - MapManager.TileVisualOffset;
            float feetHeight = -feetWorld.z;
            float maxHorizDist = _physicalCapsule.radius + PullUpHorizTolerance;
            float bestDistSq = maxHorizDist * maxHorizDist;
            Vector3 bestSupport = default;
            Vector2 bestFace = default;
            bool found = false;

            foreach (var line in cliffLines)
            {
                if (line.ramp || line.points == null || line.points.Length < 2 || line.ledges == null) continue;
                int segmentCount = Mathf.Min(line.points.Length - 1, line.ledges.Length);
                for (int i = 0; i < segmentCount; i++)
                {
                    if (!line.ledges[i]) continue;
                    var a = line.points[i];
                    var b = line.points[i + 1];
                    var a2 = new Vector2(a.x, a.y);
                    var b2 = new Vector2(b.x, b.y);
                    var ab = b2 - a2;
                    float lenSq = ab.sqrMagnitude;
                    if (lenSq < 1e-6f) continue;

                    float t = Mathf.Clamp01(Vector2.Dot(feetMap - a2, ab) / lenSq);
                    var closest = a2 + ab * t;
                    var delta = feetMap - closest;
                    float distSq = delta.sqrMagnitude;
                    if (distSq >= bestDistSq) continue;

                    float topHeight = Mathf.Lerp(a.z, b.z, t);
                    float belowHeight = Mathf.Lerp(a.w, b.w, t);
                    if (topHeight - belowHeight < 0.5f) continue;
                    float dropBelowLip = topHeight - feetHeight;
                    if (dropBelowLip < PullUpMinDrop || dropBelowLip > PullUpReach) continue;

                    var outNormal = SegmentOutwardNormal(line, i, t, ab);
                    if (Vector2.Dot(delta, outNormal) < -0.05f) continue;
                    var intoWall = -outNormal;
                    if (Vector2.Dot(intent, intoWall) < PullUpMinFacingDot) continue;

                    var landingMap = closest + intoWall * (_physicalCapsule.radius + 0.18f);
                    var landingWorld = landingMap + MapManager.TileVisualOffset;
                    if (!_physicalBody.TryFindSupport(landingWorld, topHeight, out var support, out _)) continue;
                    if (Mathf.Abs(-support.z - topHeight) > 0.35f) continue;
                    if (_physicalBody.OverlappingObstacles(support).Length != 0) continue;

                    bestDistSq = distSq;
                    bestSupport = support;
                    bestFace = intoWall;
                    found = true;
                }
            }

            if (!found) return false;

            _jumping = false;
            _pullingUp = true;
            _pullUpElapsed = 0;
            _pullUpStart = feetWorld;
            _pullUpEnd = bestSupport;
            _verticalSpeed = 0;
            _pressedAtWall = false;
            CurrentAirMove = AirMove.PullUp;
            _character.Controller.SetOwnedMovementInput(this, Vector2.zero, 0, immediateAcceleration: true);
            _character.Orientation.Lock(this, bestFace);
            return true;
        }

        private static Vector2 SegmentOutwardNormal(BakedCliffs.Line line, int index, float t, Vector2 ab)
        {
            if (line.normals != null && index + 1 < line.normals.Length)
            {
                var lerped = Vector2.Lerp(line.normals[index], line.normals[index + 1], t);
                if (lerped.sqrMagnitude > 0.01f) return lerped.normalized;
            }
            return new Vector2(ab.y, -ab.x).normalized;
        }

        private Vector2 MovePullUp(float dt)
        {
            var previous = _physicalBody.Position;
            _pullUpElapsed += dt;
            float progress = Mathf.Clamp01(_pullUpElapsed / PullUpDuration);
            float verticalT = Mathf.SmoothStep(0, 1, Mathf.Clamp01(progress * 2f));
            float forwardT = Mathf.SmoothStep(0, 1, Mathf.Clamp01((progress - 0.5f) * 2f));
            var planar = Vector2.Lerp((Vector2)_pullUpStart, (Vector2)_pullUpEnd, forwardT);
            float z = Mathf.Lerp(_pullUpStart.z, _pullUpEnd.z, verticalT);

            if (progress >= 1f)
            {
                _physicalBody.PlaceOnGround((Vector2)_pullUpEnd, -_pullUpEnd.z);
                _lastSupportedAt = Time.fixedTime;
                _lastSupportedHeight = -_physicalBody.Position.z;
                _verticalSpeed = 0;
                _pullingUp = false;
                _character.Orientation.Unlock(this);
                _character.Controller.ReleaseMovement(this, keepVelocity: false);
                CurrentAirMove = null;
                Landed?.Invoke(AirMove.PullUp);
                return dt > 0 ? ((Vector2)_physicalBody.Position - (Vector2)previous) / dt : Vector2.zero;
            }

            _physicalBody.PlaceOnLadder(new Vector3(planar.x, planar.y, z));
            return dt > 0 ? (planar - (Vector2)previous) / dt : Vector2.zero;
        }

        private void TryMountPhysicalLadder(Vector2 velocity)
        {
            if (!_physicalBody.IsGrounded || Mathf.Abs(velocity.y) <= Mathf.Abs(velocity.x)) return;
            var feet = (Vector2)_physicalBody.Position - MapManager.TileVisualOffset;
            if (!_ground.TryLadder(feet, RailBelow, RailAbove, out var ladder)) return;
            float edge = ladder.y + 1;
            if (velocity.y > 0 ? feet.y >= edge : feet.y < edge) return;

            float rail = edge - _physicalCapsule.radius - GroundClearance;
            _ladderProgress = feet.y - rail + (velocity.y < 0 ? 1 : 0);
            _ladderInput = velocity.y;
            _ladder = ladder;
            _character.Orientation.Lock(this, Vector2.up);
        }

        private Vector2 MoveOnPhysicalLadder(Vector2Int ladder, float dt)
        {
            var origin = MapManager.TileVisualOffset;
            float edge = ladder.y + 1 + origin.y;
            float clearance = _physicalCapsule.radius + GroundClearance;
            float rail = edge - clearance;
            float lowerEnd = -LadderExitDistance;
            float upperEnd = 1 + 2 * clearance;
            _ladderProgress = Mathf.Clamp(_ladderProgress + _ladderInput * dt, lowerEnd, upperEnd);
            float x = ladder.x + 0.5f + origin.x;
            float y = rail + Mathf.Min(0, _ladderProgress) + Mathf.Max(0, _ladderProgress - 1);
            float lower = _heights.GroundHeight(new Vector2(ladder.x + 0.5f, ladder.y + 0.5f));
            float height = lower + Mathf.Clamp01(_ladderProgress);

            if (_ladderProgress == lowerEnd || _ladderProgress == upperEnd)
            {
                _physicalBody.PlaceOnGround(new Vector2(x, y), height);
                _lastSupportedAt = Time.fixedTime;
                _lastSupportedHeight = -_physicalBody.Position.z;
                _verticalSpeed = 0;
                _ladder = null;
                _character.Orientation.Unlock(this);
                if (_ladderProgress == upperEnd) Landed?.Invoke(AirMove.LadderTop);
            }
            else
                _physicalBody.PlaceOnLadder(new Vector3(x, y, -height));

            // The snap onto the rail is no speed to leave the ladder with.
            return Vector2.up * _ladderInput;
        }

        private Vector3 ApplyInterpolatedVisualPosition()
        {
            if (_physicalBody == null) return default;
            float alpha = Time.fixedDeltaTime > 0f
                ? Mathf.Clamp01((Time.time - Time.fixedTime) / Time.fixedDeltaTime)
                : 1f;
            return _physicalBody.ApplyVisualPosition(alpha);
        }

        private void UpdatePhysicalPose(Vector3 visual)
        {
            bool inAir = CurrentAirMove != null;
            float? shadowHeight = inAir ? _physicalBody.SurfaceHeightBelow(_heights.TopLevel + JumpApex + CharacterHeight) : null;
            Upright.SetResolvedPose(-visual.z, inAir, shadowHeight);
        }
    }
}
