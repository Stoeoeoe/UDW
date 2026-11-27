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
        private WorldMaps _maps;
        private Vector2 _origin;
        private Vector2 _offset;

        /// <param name="origin">World position of the maps' south-west corner.</param>
        public void Bind(WorldMaps maps, Material spriteMaterial, Vector2 origin = default)
        {
            if (maps == null || !spriteMaterial || !transform.parent)
                throw new InvalidOperationException("An upright sprite needs maps, its material and a parent ground point.");
            // Only the first bind sees the authored offset; afterwards this component owns the position.
            if (_maps == null) _offset = transform.localPosition;
            _renderer = GetComponent<SpriteRenderer>();
            _renderer.sharedMaterial = spriteMaterial;
            _maps = maps;
            _origin = origin;
            transform.localRotation = Quaternion.identity;
            transform.rotation = Quaternion.Euler(-90, 0, 0); // sprite up becomes height (-Z), facing south
            LateUpdate();
        }

        private void LateUpdate()
        {
            if (_maps == null) return;
            var sprite = _renderer.sprite;
            if (!sprite) return;

            var ground = (Vector2)transform.parent.position + _offset;
            var tile = Vector2Int.FloorToInt(ground - _origin);
            var level = tile.x >= 0 && tile.y >= 0 && tile.x < _maps.Width && tile.y < _maps.Height
                ? _maps.LevelAt(tile.x, tile.y)
                : 0;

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
