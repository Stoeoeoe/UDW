using System;
using UnityEngine;

namespace Core.PixelWorld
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
    }

    /// <summary>The flat color a ground material is drawn with, and the color of its texels that border lower materials.</summary>
    [Serializable]
    public struct GroundMaterialColors
    {
        public GroundMaterial material;
        public Color color;
        public Color rim;

        public GroundMaterialColors(GroundMaterial material, Color32 color, Color32 rim)
        {
            this.material = material;
            this.color = color;
            this.rim = rim;
        }
    }

    /// <summary>
    /// The ground material of a world at <see cref="CellsPerTile"/> × <see cref="CellsPerTile"/> cells per tile,
    /// row-major from the south-west corner. Gameplay reads one material per tile through <see cref="MainAt"/>.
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

        public GroundMaterial[] Cells { get; }

        public GroundMaterialMap(int tilesWide, int tilesHigh)
        {
            if (tilesWide <= 0 || tilesHigh <= 0)
                throw new ArgumentOutOfRangeException(nameof(tilesWide), "A material map needs a positive size.");
            Width = tilesWide * CellsPerTile;
            Height = tilesHigh * CellsPerTile;
            Cells = new GroundMaterial[Width * Height];
        }

        public GroundMaterial At(int x, int y) => Cells[y * Width + x];

        public void Set(int x, int y, GroundMaterial material) => Cells[y * Width + x] = material;

        /// <summary>Covers whole tiles with one material.</summary>
        public void FillTiles(RectInt tiles, GroundMaterial material)
        {
            for (var y = tiles.yMin * CellsPerTile; y < tiles.yMax * CellsPerTile; y++)
            for (var x = tiles.xMin * CellsPerTile; x < tiles.xMax * CellsPerTile; x++)
                Set(x, y, material);
        }

        /// <summary>The material covering most of a tile; a tie goes to the material stacked higher.</summary>
        public GroundMaterial MainAt(int tileX, int tileY)
        {
            Span<int> counts = stackalloc int[MaterialCount];
            for (var y = 0; y < CellsPerTile; y++)
            for (var x = 0; x < CellsPerTile; x++)
                counts[(int)At(tileX * CellsPerTile + x, tileY * CellsPerTile + y)]++;

            var main = 0;
            for (var i = 1; i < counts.Length; i++)
                if (counts[i] >= counts[main]) main = i;
            return (GroundMaterial)main;
        }

        /// <summary>One texel per cell holding its material, for the ground shader.</summary>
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
