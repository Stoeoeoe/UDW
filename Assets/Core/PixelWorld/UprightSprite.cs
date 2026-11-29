using System;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>
    /// Stands a sprite upright in the pixel world. Its ground point is the parent's XY position plus the offset this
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
        private float _hopStart;
        private float _hopDuration;
        private float _hopHeight;
        private SpriteRenderer _airShadow;

        /// <param name="origin">World position of the maps' south-west corner.</param>
        public void Bind(IGroundHeight ground, Material spriteMaterial, Vector2 origin = default)
        {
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
        }

        /// <summary>
        /// A shadow lying flat on the ground under the sprite's ground point, shown only while the sprite is in the air
        /// (hopping), so the hop reads as leaving the ground. It must not be a child of this object, which stands upright.
        /// </summary>
        public void SetAirShadow(SpriteRenderer shadow)
        {
            if (!shadow || shadow.transform.IsChildOf(transform))
                throw new ArgumentException("The air shadow must be a renderer outside the upright sprite.", nameof(shadow));
            _airShadow = shadow;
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
            var groundLevel = _ground.GroundHeight(ground - _origin);
            var level = groundLevel;
            var hop = _hopDuration > 0 ? (Time.time - _hopStart) / _hopDuration : 1;
            if (hop < 1) level += 4 * _hopHeight * hop * (1 - hop);
            if (_airShadow)
            {
                _airShadow.enabled = hop < 1;
                // Flat on the ground plane, a hair above the land so it draws over it.
                _airShadow.transform.SetPositionAndRotation(
                    new Vector3(Snap(ground.x), Snap(ground.y), -(groundLevel + 0.01f)), Quaternion.identity);
            }

            // Snap the sprite's lower-left corner to world texels, then offset back to the pivot.
            var corner = (Vector2)sprite.bounds.min;
            var x = Snap(ground.x + corner.x) - corner.x;
            var y = Snap(ground.y);
            var height = Snap(level + corner.y) - corner.y;
            transform.position = new Vector3(x, y, -height);
        }

        private static float Snap(float value) =>
            Mathf.Round(value * PixelWorldCamera.PixelsPerUnit) / PixelWorldCamera.PixelsPerUnit;
    }
}
