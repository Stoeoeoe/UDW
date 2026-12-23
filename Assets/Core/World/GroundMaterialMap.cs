using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>What covers the ground, in stacking order: at a border a material overlaps every material before it.</summary>
    public enum GroundMaterial : byte
    {
        Sand,
        Dirt,
        Mud,
        Gravel,
        Stone,
        ForestFloor,
        Grass,
        Cobblestone,
        /// <summary>Bare rock, painted on the ground like any other material.</summary>
        Rock,
        AshSand,
        AshDirt,
        ScorchedGrass,
        Basalt,
    }

    /// <summary>
    /// The ground material of a world at <see cref="CellsPerTile"/> × <see cref="CellsPerTile"/> cells per tile,
    /// row-major from the south-west corner. A cell may blend two materials: its own, in <see cref="Cells"/>, and a
    /// lighter one in <see cref="Blends"/> with its weight out of 255 in <see cref="BlendWeights"/>. Gameplay reads one
    /// material per tile through <see cref="MainAt"/>.
    /// </summary>
    public sealed class GroundMaterialMap
    {
        /// <summary>Cells along each side of a tile. The ground shader assumes the same value.</summary>
        public const int CellsPerTile = 4;

        public static readonly int MaterialCount = Enum.GetValues(typeof(GroundMaterial)).Length;

        /// <summary>Width in cells.</summary>
        public int Width { get; }

        /// <summary>Height in cells.</summary>
        public int Height { get; }

        /// <summary>Each cell's material, the heavier where the cell blends two.</summary>
        public GroundMaterial[] Cells { get; }

        /// <summary>Each cell's lighter material, where <see cref="BlendWeights"/> is above 0.</summary>
        public GroundMaterial[] Blends { get; }

        /// <summary>The weight of each cell's lighter material, out of 255: at most 127, and 0 where the cell is one material.</summary>
        public byte[] BlendWeights { get; }

        public GroundMaterialMap(int tilesWide, int tilesHigh)
        {
            if (tilesWide <= 0 || tilesHigh <= 0)
                throw new ArgumentOutOfRangeException(nameof(tilesWide), "A material map needs a positive size.");
            Width = tilesWide * CellsPerTile;
            Height = tilesHigh * CellsPerTile;
            Cells = new GroundMaterial[Width * Height];
            Blends = new GroundMaterial[Width * Height];
            BlendWeights = new byte[Width * Height];
        }

        public GroundMaterial At(int x, int y) => Cells[y * Width + x];

        /// <summary>Covers a cell with one material.</summary>
        public void Set(int x, int y, GroundMaterial material) => Set(x, y, material, material, 0);

        /// <summary>Blends two materials in a cell, the second weighing <paramref name="weight"/> out of 255.</summary>
        public void Set(int x, int y, GroundMaterial material, GroundMaterial blend, byte weight)
        {
            if (weight > 127) (material, blend, weight) = (blend, material, (byte)(255 - weight));
            if (material == blend) weight = 0;
            var index = y * Width + x;
            Cells[index] = material;
            Blends[index] = blend;
            BlendWeights[index] = weight;
        }

        /// <summary>Covers whole tiles with one material.</summary>
        public void FillTiles(RectInt tiles, GroundMaterial material)
        {
            for (var y = tiles.yMin * CellsPerTile; y < tiles.yMax * CellsPerTile; y++)
            for (var x = tiles.xMin * CellsPerTile; x < tiles.xMax * CellsPerTile; x++)
                Set(x, y, material);
        }

        /// <summary>The material with the most weight over a tile's cells; a tie goes to the material stacked higher.</summary>
        public GroundMaterial MainAt(int tileX, int tileY)
        {
            Span<int> counts = stackalloc int[MaterialCount];
            for (var y = 0; y < CellsPerTile; y++)
            for (var x = 0; x < CellsPerTile; x++)
            {
                var index = (tileY * CellsPerTile + y) * Width + tileX * CellsPerTile + x;
                counts[(int)Cells[index]] += 255 - BlendWeights[index];
                counts[(int)Blends[index]] += BlendWeights[index];
            }

            var main = 0;
            for (var i = 1; i < counts.Length; i++)
                if (counts[i] >= counts[main]) main = i;
            return (GroundMaterial)main;
        }

        /// <summary>One texel per cell holding its heavier material, for the ground shader.</summary>
        public Texture2D CreateTexture()
        {
            var bytes = new byte[Cells.Length];
            for (var i = 0; i < bytes.Length; i++) bytes[i] = (byte)Cells[i];
            var texture = new Texture2D(Width, Height, TextureFormat.R8, false, true)
            {
                name = "Ground materials",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixelData(bytes, 0);
            texture.Apply(false, true);
            return texture;
        }
    }
}
