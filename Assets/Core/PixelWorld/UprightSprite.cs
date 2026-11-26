using System;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>
    /// Stands a sprite upright in the pixel world. The parent's XY position is the logical ground point; the sprite's
    /// pivot is placed there, on top of the terrain, in a plane facing south. Its texel grid is snapped to world texels,
    /// so it draws one texel per pixel like the terrain.
    /// </summary>
    [RequireComponent(typeof(SpriteRenderer))]
    public sealed class UprightSprite : MonoBehaviour
    {
        private SpriteRenderer _renderer;
        private WorldMaps _maps;

        public void Bind(WorldMaps maps, Material spriteMaterial)
        {
            if (maps == null || !spriteMaterial || !transform.parent)
                throw new InvalidOperationException("An upright sprite needs maps, its material and a parent ground point.");
            _renderer = GetComponent<SpriteRenderer>();
            _renderer.sharedMaterial = spriteMaterial;
            _maps = maps;
            transform.localRotation = Quaternion.identity;
            transform.rotation = Quaternion.Euler(-90, 0, 0); // sprite up becomes height (-Z), facing south
            LateUpdate();
        }

        private void LateUpdate()
        {
            if (_maps == null) return;
            var sprite = _renderer.sprite;
            if (!sprite) return;

            var ground = (Vector2)transform.parent.position;
            var tile = Vector2Int.FloorToInt(ground);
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
