using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>Sweeps a character's capsule through the terrain. Positions denote feet and up is negative Z.</summary>
    internal sealed class TerrainBody3D
    {
        private const float Skin = 0.01f;
        private const float Probe = 0.08f;
        private const float MinGroundDot = 0.5f; // Authored ramps reach 45 degrees.
        private const int SlideIterations = 5;
        private const float SlideOffStep = 0.05f;
        private readonly Transform _root;
        private readonly CapsuleCollider _capsule;
        private readonly Vector2 _feetOffset;
        private readonly int _mask;
        private Vector3 _previousPosition;

        public Vector3 Position { get; private set; }
        public bool IsGrounded { get; private set; }
        public bool HitCeiling { get; private set; }
        public Vector3 GroundNormal { get; private set; }

        public TerrainBody3D(Transform root, CapsuleCollider capsule, Vector2 feetOffset, int mask)
        {
            if (mask == 0 || capsule.direction != 2 || capsule.radius <= Skin ||
                capsule.height < 2 * capsule.radius || capsule.transform.lossyScale != Vector3.one ||
                capsule.transform.rotation != Quaternion.identity || capsule.center != new Vector3(0, 0, -capsule.height / 2))
                throw new InvalidOperationException($"Character '{root.name}' needs a terrain mask and an unscaled Z-axis capsule extending up from its feet.");
            _root = root;
            _capsule = capsule;
            _feetOffset = feetOffset;
            _mask = mask;
        }

        public void PlaceOnGround(Vector2 feet, float expectedHeight)
        {
            if (!float.IsFinite(expectedHeight))
                throw new InvalidOperationException($"Character '{_root.name}' cannot be placed outside the terrain at {feet}.");

            // Start above the intended surface so the capsule can settle onto a slope as well as flat ground.
            Physics.SyncTransforms();
            if (!TryFindSupport(feet, expectedHeight, out var position, out var normal))
                throw new InvalidOperationException($"Character '{_root.name}' has no terrain support at {feet} near height {expectedHeight}.");
            _previousPosition = Position = position;
            IsGrounded = true;
            GroundNormal = normal;
            ApplyPosition(Position);
        }

        internal bool TryFindSupport(Vector2 feet, float height, out Vector3 position, out Vector3 normal)
        {
            position = default;
            normal = default;
            if (!float.IsFinite(height)) return false;
            var origin = new Vector3(feet.x, feet.y, -height - _capsule.radius);
            if (!Cast(origin, Vector3.forward, _capsule.radius * 2, out var hit) ||
                Vector3.Dot(hit.normal, Vector3.back) < MinGroundDot) return false;
            position = origin + Vector3.forward * Mathf.Max(0, hit.distance - Skin);
            normal = hit.normal;
            return true;
        }

        internal bool IsObstructed(Vector3 from, Vector3 to, out RaycastHit hit)
        {
            var move = to - from;
            if (move.sqrMagnitude > Skin * Skin)
                return Cast(from, move.normalized, move.magnitude - Skin, out hit);
            hit = default;
            return false;
        }

        private bool Overlaps(Vector3 feet)
        {
            CapsuleEnds(feet, out var top, out var bottom);
            return Physics.CheckCapsule(top, bottom, _capsule.radius - 2 * Skin, _mask, QueryTriggerInteraction.Ignore);
        }

        internal Collider[] OverlappingObstacles(Vector3 feet)
        {
            CapsuleEnds(feet, out var top, out var bottom);
            return Physics.OverlapCapsule(top, bottom, _capsule.radius - 2 * Skin, _mask, QueryTriggerInteraction.Ignore);
        }

        internal void FollowCinematicGround(Vector2 feet, float height)
        {
            if (!float.IsFinite(height))
                throw new InvalidOperationException($"Character '{_root.name}' has no cinematic ground at {feet}.");
            RestorePhysicsPosition();
            _previousPosition = Position;
            Position = new Vector3(feet.x, feet.y, -height);
            IsGrounded = true;
            GroundNormal = Vector3.back;
            ApplyPosition(Position);
        }

        public void PlaceOnLadder(Vector3 feet)
        {
            RestorePhysicsPosition();
            _previousPosition = Position;
            Position = feet;
            IsGrounded = false;
            GroundNormal = Vector3.zero;
            ApplyPosition(Position);
        }

        public Vector2 Move(Vector3 displacement, float deltaTime, bool followGround, out Vector2 velocityAfterWall)
        {
            RestorePhysicsPosition();
            _previousPosition = Position;
            StepBackFromSurfaces();
            var start = Position;
            velocityAfterWall = (Vector2)displacement / deltaTime;
            if (followGround)
                displacement.z = -(GroundNormal.x * displacement.x + GroundNormal.y * displacement.y) / GroundNormal.z;
            IsGrounded = false;
            GroundNormal = Vector3.zero;
            HitCeiling = false;
            var remaining = displacement;
            var lastWall = Vector3.zero;
            for (int i = 0; i < SlideIterations && remaining.sqrMagnitude > 0.00000001f; i++)
            {
                float distance = remaining.magnitude;
                var direction = remaining / distance;
                if (!Cast(Position, direction, distance + Skin, out var hit))
                {
                    Position += remaining;
                    break;
                }

                // Stop a skin's width from the surface itself, however slanted the way to it.
                float travel = Mathf.Clamp(hit.distance - Skin / -Vector3.Dot(direction, hit.normal), 0, distance);
                Position += direction * travel;
                remaining -= direction * travel;
                var normal = hit.normal;
                float groundDot = Vector3.Dot(normal, Vector3.back);
                if (direction.z < 0 && groundDot < -MinGroundDot) HitCeiling = true;
                if (Mathf.Abs(groundDot) < MinGroundDot)
                {
                    var wall = ((Vector2)normal).normalized;
                    // The distance covered before a hit is not the velocity leaving the hit.
                    // Carry only the tangent along the wall into the next jump step.
                    float intoWall = Vector2.Dot(velocityAfterWall, wall);
                    if (intoWall < 0) velocityAfterWall -= wall * intoWall;
                    // A steep leaning face does not add lift to a jump. On the way down,
                    // keep the real normal so the body slides toward the foot of the cliff.
                    if (groundDot > 0 && (followGround || displacement.z < 0)) normal = wall;
                }
                remaining = Vector3.ProjectOnPlane(remaining, normal);
                if (Mathf.Abs(groundDot) < MinGroundDot)
                {
                    // Between two walls only the seam they meet in is free; bouncing between them would shake the character.
                    if (Vector3.Dot(remaining, lastWall) < 0)
                        remaining = Vector3.Project(remaining, Vector3.Cross(lastWall, normal));
                    lastWall = normal;
                }
                // Nor does sliding ever lead a walk back.
                if (followGround && Vector2.Dot(remaining, displacement) < 0) remaining = new Vector3(0, 0, remaining.z);
            }

            // Pushed between two walls, the character could squeeze through a gap too narrow for it. It only falls or rises
            // there.
            if (Overlaps(Position) && !Overlaps(start))
            {
                Position = new Vector3(start.x, start.y, Position.z);
                if (Overlaps(Position)) Position = start;
            }

            // Sliding off a lip moves the character without giving it speed.
            var moved = Position - start;
            if (followGround || displacement.z >= 0)
            {
                ProbeGround(followGround || displacement.z > 0);
                if (!IsGrounded && !CanFall())
                {
                    // Wedged, as between a cliff's face and a tree: stands there, so the character can jump out.
                    IsGrounded = true;
                    GroundNormal = Vector3.back;
                }
            }
            ApplyPosition(Position);
            return (Vector2)moved / deltaTime;
        }

        // Sliding through a tight corner uses up the skin bit by bit. A leaning wall pushes the character aside, not up.
        private void StepBackFromSurfaces()
        {
            var from = Position;
            CapsuleEnds(Position, out var top, out var bottom);
            foreach (var other in Physics.OverlapCapsule(top, bottom, _capsule.radius - Skin / 2, _mask, QueryTriggerInteraction.Ignore))
                if (!other.transform.IsChildOf(_root) && TryPushOut(Position, other, out var push))
                {
                    var aside = (Vector2)push;
                    Position += Mathf.Abs(push.z) < MinGroundDot * push.magnitude
                        ? (Vector3)(aside * (push.sqrMagnitude / aside.sqrMagnitude))
                        : push;
                }
            // In a gap too narrow for the character, away from one wall is into the other.
            if (Overlaps(Position) && !Overlaps(from)) Position = from;
        }

        public float? SurfaceHeightBelow(float distance)
        {
            var hits = Physics.RaycastAll(Position, Vector3.forward, distance, _mask, QueryTriggerInteraction.Ignore);
            return Closest(hits, Vector3.forward, out var hit) ? -hit.point.z : null;
        }

        internal bool HasClearReach(Vector3 from, Vector3 to) =>
            !Physics.Linecast(from, to, _mask, QueryTriggerInteraction.Ignore);

        private void ProbeGround(bool snap)
        {
            if (!Cast(Position, Vector3.forward, Probe + Skin, out var hit) ||
                Vector3.Dot(hit.normal, Vector3.back) < MinGroundDot)
            {
                // At the foot of a leaning wall the capsule's side meets the wall before its bottom meets the ground.
                if (!RayDownTheMiddle(out var ground) || Vector3.Dot(ground.normal, Vector3.back) < MinGroundDot ||
                    ground.distance - _capsule.radius > (snap ? Probe : Skin * 2)) return;
                IsGrounded = true;
                GroundNormal = ground.normal;
                return;
            }
            if (hit.distance > Skin * 2 && !snap) return;
            // The capsule's round bottom still touches a cliff lip while its middle hangs over the drop. It slides off the
            // lip, or stands on it where something leaves no room to fall.
            if (!RayDownTheMiddle(out _) && SlideOff(hit.point)) return;
            if (snap) Position += Vector3.forward * Mathf.Max(0, hit.distance - Skin);
            IsGrounded = true;
            GroundNormal = hit.normal;
        }

        private bool SlideOff(Vector3 lip)
        {
            var away = ((Vector2)(Position - lip)).normalized;
            if (away == Vector2.zero || Cast(Position, away, SlideOffStep + Skin, out _)) return false;
            Position += (Vector3)away * SlideOffStep;
            return true;
        }

        private bool CanFall()
        {
            var feet = Position;
            var remaining = Vector3.forward * Probe;
            for (int i = 0; i < SlideIterations && remaining.sqrMagnitude > 0.00000001f; i++)
            {
                float distance = remaining.magnitude;
                var direction = remaining / distance;
                if (!Cast(feet, direction, distance + Skin, out var hit)) return true;
                float travel = Mathf.Clamp(hit.distance - Skin / -Vector3.Dot(direction, hit.normal), 0, distance);
                feet += direction * travel;
                remaining = Vector3.ProjectOnPlane(remaining - direction * travel, hit.normal);
            }
            return feet.z - Position.z > Probe * 0.1f;
        }

        // It reaches below the feet as far as a 45-degree ramp lies under the middle of a capsule resting on it, plus the
        // probe.
        private bool RayDownTheMiddle(out RaycastHit hit)
        {
            var origin = Position + Vector3.back * _capsule.radius;
            var hits = Physics.RaycastAll(origin, Vector3.forward, _capsule.radius * 1.5f + Probe, _mask,
                QueryTriggerInteraction.Ignore);
            return Closest(hits, Vector3.forward, out hit);
        }

        private bool Cast(Vector3 feet, Vector3 direction, float distance, out RaycastHit hit)
        {
            CapsuleEnds(feet, out var top, out var bottom);
            var hits = Physics.CapsuleCastAll(top, bottom, _capsule.radius - Skin, direction, distance, _mask,
                QueryTriggerInteraction.Ignore);
            // A sweep that starts touching a surface reports it as blocking every way. Only the way into it is blocked.
            for (int i = 0; i < hits.Length; i++)
                if (hits[i].distance == 0 && !hits[i].collider.transform.IsChildOf(_root))
                {
                    hits[i].normal = TryPushOut(feet, hits[i].collider, out var push) ? push.normalized : direction;
                    hits[i].point = bottom - hits[i].normal * _capsule.radius;
                }
            return Closest(hits, direction, out hit);
        }

        private bool TryPushOut(Vector3 feet, Collider other, out Vector3 push)
        {
            var touches = Physics.ComputePenetration(_capsule, feet, Quaternion.identity, other, other.transform.position,
                other.transform.rotation, out var direction, out var distance);
            push = direction * distance;
            return touches;
        }

        private void CapsuleEnds(Vector3 feet, out Vector3 top, out Vector3 bottom)
        {
            var center = feet + _capsule.center;
            float half = _capsule.height / 2 - _capsule.radius;
            top = center + Vector3.back * half;
            bottom = center + Vector3.forward * half;
        }

        private bool Closest(RaycastHit[] hits, Vector3 direction, out RaycastHit closest)
        {
            closest = default;
            float distance = float.PositiveInfinity;
            foreach (var hit in hits)
            {
                if (hit.collider.transform.IsChildOf(_root) || Vector3.Dot(hit.normal, direction) >= -0.001f ||
                    hit.distance >= distance) continue;
                closest = hit;
                distance = hit.distance;
            }
            return distance < float.PositiveInfinity;
        }

        internal Vector3 ApplyVisualPosition(float alpha)
        {
            var visual = Vector3.Lerp(_previousPosition, Position, Mathf.Clamp01(alpha));
            ApplyPosition(visual);
            return visual;
        }

        internal void RestorePhysicsPosition() => ApplyPosition(Position);

        private void ApplyPosition(Vector3 position)
        {
            _root.position = new Vector3(position.x - _feetOffset.x, position.y - _feetOffset.y, _root.position.z);
            _capsule.transform.position = position;
        }
    }
}
