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
        private static readonly int IndexMapId = Shader.PropertyToID("_IndexMap");

        private SpriteRenderer _renderer;
        private WorldMaps _maps;
        private PixelWorldLook _look;
        private MaterialPropertyBlock _properties;
        private Texture2D _boundSheet;

        public void Bind(WorldMaps maps, PixelWorldLook look, Material spriteMaterial)
        {
            if (maps == null || look == null || !spriteMaterial || !transform.parent)
                throw new InvalidOperationException("An upright sprite needs maps, the look, its material and a parent ground point.");
            _renderer = GetComponent<SpriteRenderer>();
            _renderer.sharedMaterial = spriteMaterial;
            _maps = maps;
            _look = look;
            _properties = new MaterialPropertyBlock();
            transform.localRotation = Quaternion.identity;
            transform.rotation = Quaternion.Euler(-90, 0, 0); // sprite up becomes height (-Z), facing south
            LateUpdate();
        }

        private void LateUpdate()
        {
            if (_maps == null) return;
            var sprite = _renderer.sprite;
            if (!sprite) return;

            if (sprite.texture != _boundSheet)
            {
                _boundSheet = sprite.texture;
                _renderer.GetPropertyBlock(_properties);
                _properties.SetTexture(IndexMapId, _look.IndexSheet(_boundSheet));
                _renderer.SetPropertyBlock(_properties);
            }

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
