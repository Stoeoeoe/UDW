using System.Collections.Generic;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>An imported Vulcanus island, ready for the PixelWorld preview.</summary>
    public sealed class PixelIsland : ScriptableObject
    {
        [SerializeField] private int width;
        [SerializeField] private int height;
        [SerializeField] private byte[] levels;
        [SerializeField] private Vector2Int arrival;
        [SerializeField] private bool forested;
        [SerializeField] private Vector2Int[] trees;

        public Vector2 ArrivalCenter => (Vector2)arrival + new Vector2(0.5f, 0.5f);
        public int ArrivalElevation => levels[arrival.y * width + arrival.x];
        public IReadOnlyList<Vector2Int> Trees => trees;

        public void Initialize(int mapWidth, int mapHeight, byte[] mapLevels, Vector2Int arrivalCell, bool isForested, Vector2Int[] treeCells)
        {
            width = mapWidth;
            height = mapHeight;
            levels = mapLevels;
            arrival = arrivalCell;
            forested = isForested;
            trees = treeCells;
        }

        public WorldMaps CreateMaps()
        {
            var maps = new WorldMaps(width, height);
            for (var i = 0; i < levels.Length; i++)
            {
                maps.Levels[i] = levels[i];
                maps.Ground[i] = levels[i] switch
                {
                    0 => WorldGround.Water,
                    1 => forested ? WorldGround.Grass : WorldGround.Sand,
                    2 => WorldGround.Grass,
                    3 => WorldGround.Rock,
                    _ => throw new System.InvalidOperationException("Unexpected imported island elevation."),
                };
            }

            return maps;
        }
    }
}
