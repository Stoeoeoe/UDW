using System;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>
    /// A small hand-made layout for judging how elevation looks, independent of generation, within one screen south of
    /// the location's house: the house stands on a terrace one level up, reached by a north ramp, and in front of it a
    /// raised block has a north, an east and a west ramp, all three tiles wide, and a ladder up its south face. Ground east of the block is dirt, the
    /// rest grass, and a cobbled path leads up the terrace ramp, so it shows as stairs.
    /// </summary>
    public static class SlopeShowcase
    {
        private static readonly RectInt Block = new(36, 30, 11, 6);
        private const int TerraceY = 40;
        private const int DirtX = 49;
        private static readonly RectInt StairPath = new(52, 33, 3, 10);

        public static WorldMaps CreateMaps(int width, int height)
        {
            if (width < 64 || height < 64)
                throw new ArgumentOutOfRangeException(nameof(width), "The slope showcase needs at least 64 by 64 tiles.");

            var maps = new WorldMaps(width, height);
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
                maps.Levels[maps.Index(x, y)] = y >= TerraceY || Block.Contains(new Vector2Int(x, y)) ? 1 : 0;

            for (var lane = 0; lane < 3; lane++)
            {
                maps.AddNorthRamp(52 + lane, TerraceY - 1);
                maps.AddNorthRamp(Block.x + 4 + lane, Block.y - 1);
                maps.Slopes[maps.Index(Block.xMin - 1, Block.y + 1 + lane)] = TileSlope.RisesEast;
                maps.Slopes[maps.Index(Block.xMax, Block.y + 1 + lane)] = TileSlope.RisesWest;
            }

            // A ladder up the block's south face, east of its north ramp.
            maps.Ladders.Add(new Vector2Int(Block.x + 8, Block.y - 1));

            return maps;
        }

        public static GroundMaterialMap CreateMaterials(WorldMaps maps)
        {
            var materials = new GroundMaterialMap(maps.Width, maps.Height);
            materials.FillTiles(new RectInt(0, 0, DirtX, maps.Height), GroundMaterial.Grass);
            materials.FillTiles(new RectInt(DirtX, 0, maps.Width - DirtX, maps.Height), GroundMaterial.Dirt);
            materials.FillTiles(StairPath, GroundMaterial.Cobblestone);
            return materials;
        }
    }
}
