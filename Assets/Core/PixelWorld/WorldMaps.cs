using System;

namespace Core.PixelWorld
{
    /// <summary>Ground cover of one tile. Ad-hoc for the generation proof of concept.</summary>
    public enum WorldGround : byte
    {
        Grass,
        Dirt,
        Sand,
        Water,
        Rock,
    }

    /// <summary>The 2D maps a generated world is built from, one value per tile, row-major from the south-west corner.</summary>
    public sealed class WorldMaps
    {
        public int Width { get; }
        public int Height { get; }

        /// <summary>Terrain height in whole levels. One level is one tile (16 px) of cliff.</summary>
        public int[] Levels { get; }

        public WorldGround[] Ground { get; }

        public WorldMaps(int width, int height)
        {
            if (width <= 0 || height <= 0) throw new ArgumentOutOfRangeException(nameof(width), "World maps need a positive size.");
            Width = width;
            Height = height;
            Levels = new int[width * height];
            Ground = new WorldGround[width * height];
        }

        public int Index(int x, int y) => y * Width + x;

        public int LevelAt(int x, int y) => Levels[Index(x, y)];
    }
}
