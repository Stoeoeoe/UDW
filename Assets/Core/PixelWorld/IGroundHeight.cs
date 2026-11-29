using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>The height of the ground things stand on, in levels.</summary>
    public interface IGroundHeight
    {
        /// <param name="mapPosition">Position in tiles from the maps' south-west corner.</param>
        float GroundHeight(Vector2 mapPosition);
    }
}
