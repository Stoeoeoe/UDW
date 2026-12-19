using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Stands a sprite upright on the terrain. Its ground point is the parent's XY position plus the offset this
    /// object had from the parent when bound (a character's graphics usually sit at its feet, below the root); the
    /// sprite's pivot is placed there, on top of the terrain, in a plane facing south. Its texel grid is snapped to world texels,
    /// so it draws one texel per pixel like the terrain.
    /// </summary>
    [RequireComponent(typeof(SpriteRenderer))]
    public sealed class UprightSprite : MonoBehaviour
    {
        private SpriteRenderer _renderer;
        private IGroundHeight _ground;
        private Vector2 _origin;
        private Vector2 _offset;
        private bool _onBottomEdge;
        // On the bottom edge: the local position this component last wrote, and how far the object's own code has
        // since moved the sprite from its authored offset (an on-screen shift in the top-down drawing).
        private Vector3 _written;
        private bool _hasWritten;
        private Vector2 _shift;
        private float _hopStart;
        private float _hopDuration;
        private float _hopHeight;
        private bool _leaping;
        private float _leapFrom;
        private float _leapTo;
        private float _leapRise;
        private float _leapFall;
        private SpriteRenderer _airShadow;
        private Sprite[] _airShadowSizes;
        private (float Height, bool InAir, float? ShadowHeight)? _resolvedPose;

        /// <summary>Height in the air, in tiles, over which the air shadow steps to its next smaller size.</summary>
        private const float ShadowStep = 0.5f;

        /// <param name="origin">World position of the maps' south-west corner.</param>
        /// <param name="onBottomEdge">
        /// For sprites drawn for the top-down view, such as items lying on the ground: the sprite stands on its bottom
        /// edge where that edge lies in the top-down drawing, instead of on its pivot at the ground point. On flat ground it
        /// keeps its place on screen. The object's own code may still move the sprite, as a pickup lifts its art when
        /// collected: a move of its local position away from where this component put it counts as a shift on screen, so
        /// moving it up raises it.
        /// </param>
        public void Bind(IGroundHeight ground, Material spriteMaterial, Vector2 origin = default, bool onBottomEdge = false)
        {
            _onBottomEdge = onBottomEdge;
            if (ground == null || !spriteMaterial || !transform.parent)
                throw new InvalidOperationException("An upright sprite needs the ground height, its material and a parent ground point.");
            // Only the first bind sees the authored offset; afterwards this component owns the position.
            if (_ground == null) _offset = transform.localPosition;
            _renderer = GetComponent<SpriteRenderer>();
            _renderer.sharedMaterial = spriteMaterial;
            _ground = ground;
            _origin = origin;
            transform.localRotation = Quaternion.identity;
            transform.rotation = Quaternion.Euler(-90, 0, 0); // sprite up becomes height (-Z), facing south
            LateUpdate();
        }

        /// <summary>A short visual hop: the sprite rises and falls back along an arc, its ground point unchanged.</summary>
        /// <param name="height">Highest point of the arc, in tiles.</param>
        /// <param name="duration">Seconds from leaving the ground to landing.</param>
        public void Hop(float height, float duration)
        {
            if (height <= 0 || duration <= 0) throw new ArgumentOutOfRangeException(nameof(height), "A hop needs a height and a duration.");
            _hopStart = Time.time;
            _hopDuration = duration;
            _hopHeight = height;
            _leaping = false;
        }

        /// <summary>
        /// A visual leap between two heights, e.g. jumping up a level or dropping down one, whatever the ground below
        /// does meanwhile. The sprite follows a throw: it peaks <paramref name="apex"/> above where it started, as any
        /// jump does, and lands at the other height, so landing higher only cuts the fall short.
        /// </summary>
        public void Leap(float from, float to, float apex, float duration)
        {
            if (duration <= 0) throw new ArgumentOutOfRangeException(nameof(duration), "A leap needs a duration.");
            _hopStart = Time.time;
            _hopDuration = duration;
            _hopHeight = 0;
            _leaping = true;
            _leapFrom = from;
            _leapTo = to;
            // from + rise * t - fall * t^2 peaks apex above from and ends at to: rise^2 / (4 fall) = apex and
            // rise - fall = to - from. The apex is at least the climb, so the throw reaches the landing.
            apex = Mathf.Max(apex, to - from + 0.01f);
            _leapRise = 2 * apex + 2 * Mathf.Sqrt(apex * apex - apex * (to - from));
            _leapFall = _leapRise * _leapRise / (4 * apex);
        }

        /// <summary>
        /// The height the sprite stands at without the arc of a hop or leap: the ground below, or during a leap the
        /// height moving steadily from its start to its landing. A camera can follow it without jerking at cliff edges
        /// or bobbing with every jump.
        /// </summary>
        public float BaseHeight()
        {
            var hop = _hopDuration > 0 ? (Time.time - _hopStart) / _hopDuration : 1;
            return hop < 1 && _leaping ? Mathf.Lerp(_leapFrom, _leapTo, hop) : _ground.GroundHeight(GroundPoint - _origin);
        }

        /// <summary>The height of the character's physical body, on the ground or in the air; null without one.</summary>
        public float? PhysicalHeight => _resolvedPose?.Height;

        /// <summary>Whether the sprite is in the air, hopping or leaping.</summary>
        public bool InAir => _resolvedPose?.InAir ?? (_hopDuration > 0 && Time.time - _hopStart < _hopDuration);

        internal SpriteRenderer AirShadow => _airShadow;

        /// <summary>Seconds until the sprite touches down; zero or less on the ground.</summary>
        public float AirTimeLeft => _resolvedPose == null ? _hopStart + _hopDuration - Time.time : float.PositiveInfinity;

        internal void SetResolvedPose(float height, bool inAir, float? shadowHeight) =>
            _resolvedPose = (height, inAir, shadowHeight);

        internal void ClearResolvedPose() => _resolvedPose = null;

        /// <summary>
        /// A shadow lying flat on the ground under the sprite's ground point, shown only while the sprite is in the air,
        /// so a hop or jump reads as leaving the ground. It takes the next of <paramref name="sizes"/> (drawn from close
        /// to the ground to high up, smaller and fainter) every <see cref="ShadowStep"/> tiles the sprite is above the
        /// ground. It must not be a child of this object, which stands upright.
        /// </summary>
        public void SetAirShadow(SpriteRenderer shadow, Sprite[] sizes)
        {
            if (!shadow || shadow.transform.IsChildOf(transform))
                throw new ArgumentException("The air shadow must be a renderer outside the upright sprite.", nameof(shadow));
            if (sizes == null || sizes.Length == 0 || Array.Exists(sizes, size => !size))
                throw new ArgumentException("The air shadow needs at least one sprite size.", nameof(sizes));
            _airShadow = shadow;
            _airShadowSizes = sizes;
            _airShadow.enabled = false;
        }

        /// <summary>The point on the ground the sprite stands on, in world space.</summary>
        public Vector2 GroundPoint => (Vector2)transform.parent.position + _offset;

        private void LateUpdate()
        {
            if (_ground == null) return;
            var sprite = _renderer.sprite;
            if (!sprite) return;

            var ground = GroundPoint;
            if (_onBottomEdge)
            {
                if (_hasWritten && transform.localPosition != _written) _shift = (Vector2)transform.localPosition - _offset;
                // The bottom edge's line in the top-down drawing is the ground line; the sprite stands on it.
                var bottom = sprite.bounds.min;
                ground.y += bottom.y;
                var x0 = Snap(ground.x + _shift.x + bottom.x) - bottom.x;
                var standing = Snap(_ground.GroundHeight(ground - _origin) + _shift.y) - bottom.y;
                transform.position = new Vector3(x0, Snap(ground.y), -standing);
                _written = transform.localPosition;
                _hasWritten = true;
                return;
            }

            var groundLevel = _ground.GroundHeight(ground - _origin);
            var level = groundLevel;
            var hop = _hopDuration > 0 ? (Time.time - _hopStart) / _hopDuration : 1;
            if (hop < 1 && _leaping) level = _leapFrom + _leapRise * hop - _leapFall * hop * hop;
            else if (hop < 1) level += 4 * _hopHeight * hop * (1 - hop);
            if (_resolvedPose is { } pose) level = pose.Height;
            float? shadowHeight = _resolvedPose is { } physical ? physical.ShadowHeight : groundLevel;
            if (_airShadow)
            {
                _airShadow.enabled = InAir && shadowHeight.HasValue;
                if (_airShadow.enabled)
                {
                    var support = shadowHeight.Value;
                    var size = Mathf.Clamp(Mathf.FloorToInt((level - support) / ShadowStep), 0, _airShadowSizes.Length - 1);
                    _airShadow.sprite = _airShadowSizes[size];
                    _airShadow.transform.SetPositionAndRotation(
                        new Vector3(Snap(ground.x), Snap(ground.y), -(support + 0.01f)), Quaternion.identity);
                }
            }

            // Snap the sprite's lower-left corner to world texels, then offset back to the pivot.
            var corner = (Vector2)sprite.bounds.min;
            var x = Snap(ground.x + corner.x) - corner.x;
            var y = Snap(ground.y);
            var height = Snap(level + corner.y) - corner.y;
            transform.position = new Vector3(x, y, -height);
        }

        private static float Snap(float value) =>
            Mathf.Round(value * LowResCamera.PixelsPerUnit) / LowResCamera.PixelsPerUnit;
    }
}
