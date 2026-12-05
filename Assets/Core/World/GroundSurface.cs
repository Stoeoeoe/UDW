using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// The ground of the loaded location when it has heights (a generated location sets <see cref="Current"/> while it is
    /// loaded; elsewhere there is none): what objects on the ground stand on (<see cref="GroundObject"/>), and where the
    /// pointer points on it.
    /// </summary>
    public sealed class GroundSurface
    {
        private static GroundSurface _current;

        /// <summary>The loaded location's ground with heights, or none; setting it stands up every ground object.</summary>
        public static GroundSurface Current
        {
            get => _current;
            set
            {
                _current = value;
                if (value != null) GroundObject.StandAll();
            }
        }

        public TerrainHeightField Heights { get; }
        public Material SpriteMaterial { get; }

        /// <summary>World position of the maps' south-west corner.</summary>
        public Vector2 Origin { get; }

        private readonly LowResCamera _camera;

        public GroundSurface(TerrainHeightField heights, Material spriteMaterial, Vector2 origin, LowResCamera camera)
        {
            Heights = heights;
            SpriteMaterial = spriteMaterial;
            Origin = origin;
            _camera = camera;
        }

        /// <summary>The point of the view shown at a screen position: x as on the ground, y as the ground's y plus its height.</summary>
        public Vector2 ScreenToView(Vector2 screenPosition) => _camera.ScreenToView(screenPosition);

        /// <summary>
        /// The point on the ground shown at a screen position, in world space: the first ground along the view, as the
        /// land shader finds it. Height h at ground (x, y) shows at (x, y + h), so from the highest level down, the ground
        /// point h below the view point is shown if it stands at least h tall.
        /// </summary>
        public Vector2 ScreenToGround(Vector2 screenPosition)
        {
            var view = _camera.ScreenToView(screenPosition) - Origin;
            const float texel = 1f / TerrainHeightField.TexelsPerTile;
            for (var k = Heights.TopLevel * TerrainHeightField.TexelsPerTile; k > 0; k--)
            {
                var ground = new Vector2(view.x, view.y - k * texel);
                if (Heights.GroundHeight(ground) >= k * texel - 0.001f) return ground + Origin;
            }

            return view + Origin;
        }

        /// <summary>The map tile holding a world point on the ground.</summary>
        public Vector2Int TileAt(Vector2 groundPoint) => Vector2Int.FloorToInt(groundPoint - Origin);
    }
}
