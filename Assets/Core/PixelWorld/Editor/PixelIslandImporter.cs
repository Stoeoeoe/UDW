using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.PixelWorld.Editor
{
    [ScriptedImporter(3, "visland")]
    public sealed class PixelIslandImporter : ScriptedImporter
    {
        private const int Width = 48;
        private const int Height = 36;
        private static readonly byte[] PngSignature = { 137, 80, 78, 71, 13, 10, 26, 10 };
        private static readonly Vector2Int[] Neighbors =
        {
            Vector2Int.left, Vector2Int.right, Vector2Int.down, Vector2Int.up,
        };

        private sealed class Source
        {
            [JsonProperty(Required = Required.Always)] public string Format { get; set; }
            [JsonProperty(Required = Required.Always)] public string Archetype { get; set; }
            [JsonProperty(Required = Required.Always)] public int GeneratorRevision { get; set; }
            [JsonProperty(Required = Required.Always)] public int Width { get; set; }
            [JsonProperty(Required = Required.Always)] public int Height { get; set; }
            [JsonProperty(Required = Required.Always)] public Recipe Recipe { get; set; }
            [JsonProperty(Required = Required.Always)] public Position Arrival { get; set; }
            [JsonProperty(Required = Required.DisallowNull)] public Position[] Trees { get; set; }
            [JsonProperty(Required = Required.Always)] public string HeightMapPng { get; set; }
        }

        private sealed class Recipe
        {
            [JsonProperty(Required = Required.Always)] public uint Seed { get; set; }
            [JsonProperty(Required = Required.Always)] public int Radius { get; set; }
            [JsonProperty(Required = Required.Always)] public double Elongation { get; set; }
            [JsonProperty(Required = Required.Always)] public double Irregularity { get; set; }
        }

        private sealed class Position
        {
            [JsonProperty(Required = Required.Always)] public int X { get; set; }
            [JsonProperty(Required = Required.Always)] public int Y { get; set; }
        }

        public override void OnImportAsset(AssetImportContext ctx)
        {
            try
            {
                var source = JsonConvert.DeserializeObject<Source>(File.ReadAllText(ctx.assetPath));
                if (source == null || source.Format != "vulcanus:pixel-island/1" ||
                    source.GeneratorRevision != 1 || source.Width != Width || source.Height != Height)
                    throw new InvalidDataException("Expected a 48 × 36 island export from Vulcanus.");

                var walkingLevel = source.Archetype switch
                {
                    "base:sandbank" => 1,
                    "base:fly_in" => 2,
                    "base:forested_island" => 1,
                    _ => throw new InvalidDataException($"Unknown island archetype '{source.Archetype}'."),
                };

                var recipe = source.Recipe;
                if (recipe.Radius is < 6 or > 17 || !(recipe.Elongation >= 1 && recipe.Elongation <= 2.5) ||
                    !(recipe.Irregularity >= 0 && recipe.Irregularity <= 0.25))
                    throw new InvalidDataException("Island recipe values are out of range.");

                var levels = ReadLevels(Convert.FromBase64String(source.HeightMapPng), walkingLevel == 1 ? 255 : 85);
                var arrival = new Vector2Int(source.Arrival.X, source.Arrival.Y);
                ValidateLand(levels, arrival, walkingLevel);
                var forested = source.Archetype == "base:forested_island";
                if (forested != (source.Trees != null))
                    throw new InvalidDataException("A tree layer is required for forested islands and only supported on that archetype.");
                var trees = forested ? ValidateTrees(levels, arrival, source.Trees) : Array.Empty<Vector2Int>();

                var island = ScriptableObject.CreateInstance<PixelIsland>();
                island.name = Path.GetFileNameWithoutExtension(ctx.assetPath);
                island.Initialize(Width, Height, levels, arrival, forested, trees);
                ctx.AddObjectToAsset("island", island);
                ctx.SetMainObject(island);
            }
            catch (Exception ex) when (ex is JsonException or FormatException or IOException or InvalidDataException)
            {
                ctx.LogImportError(ex.Message);
            }
        }

        private static byte[] ReadLevels(byte[] png, int shade)
        {
            if (png.Length < 24 || !png.AsSpan(0, 8).SequenceEqual(PngSignature) ||
                System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(png.AsSpan(16, 4)) != Width ||
                System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(png.AsSpan(20, 4)) != Height)
                throw new InvalidDataException("The island height map must be a 48 × 36 PNG.");

            var texture = new Texture2D(2, 2, TextureFormat.RGBA32, false, true);
            try
            {
                if (!ImageConversion.LoadImage(texture, png) || texture.width != Width || texture.height != Height)
                    throw new InvalidDataException("Could not decode the island height map.");

                var pixels = texture.GetPixels32(); // Unity returns the bottom row first, matching island coordinates.
                var levels = new byte[pixels.Length];
                for (var i = 0; i < pixels.Length; i++)
                {
                    var pixel = pixels[i];
                    if (pixel.r % shade != 0 || pixel.g != pixel.r || pixel.b != pixel.r || pixel.a != 255)
                        throw new InvalidDataException("Height map pixels must be opaque grayscale at exact elevation steps.");
                    levels[i] = (byte)(pixel.r / shade);
                }

                return levels;
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(texture);
            }
        }

        private static void ValidateLand(byte[] levels, Vector2Int arrival, int walkingLevel)
        {
            var landCount = 0;
            for (var x = 0; x < Width; x++)
            {
                var highestProjectedRow = -1;
                for (var y = 0; y < Height; y++)
                {
                    var level = levels[y * Width + x];
                    if (level == 0) continue;
                    if (x == 0 || x == Width - 1 || y == 0 || y == Height - 1)
                        throw new InvalidDataException("The island needs one cell of water at the map edge.");
                    if (level != walkingLevel && level != walkingLevel + 1)
                        throw new InvalidDataException("A fly-in coast needs a cliff between every land cell and the water.");

                    var projectedRow = y + level;
                    if (level == walkingLevel)
                    {
                        if (projectedRow <= highestProjectedRow)
                            throw new InvalidDataException("A ridge hides part of the landing shelf from the PixelWorld camera.");
                        landCount++;
                    }
                    highestProjectedRow = Math.Max(highestProjectedRow, projectedRow);
                }
            }

            if (arrival.x < 1 || arrival.x >= Width - 1 || arrival.y < 1 || arrival.y >= Height - 1 ||
                levels[arrival.y * Width + arrival.x] != walkingLevel)
                throw new InvalidDataException("The island arrival must be on walkable terrain.");

            if (CountConnected(levels, arrival, walkingLevel) != landCount)
                throw new InvalidDataException("All walkable terrain must connect to the arrival by shared edges.");
        }

        private static Vector2Int[] ValidateTrees(byte[] levels, Vector2Int arrival, Position[] positions)
        {
            var open = (byte[])levels.Clone();
            var trees = new Vector2Int[positions.Length];
            for (var i = 0; i < positions.Length; i++)
            {
                var tree = positions[i];
                if (tree == null || tree.X < 1 || tree.X >= Width - 1 || tree.Y < 1 || tree.Y >= Height - 1 ||
                    open[tree.Y * Width + tree.X] != 1)
                    throw new InvalidDataException("Each tree needs its own land cell.");
                trees[i] = new Vector2Int(tree.X, tree.Y);
                open[tree.Y * Width + tree.X] = 0;
            }

            if (open[arrival.y * Width + arrival.x] != 1)
                throw new InvalidDataException("Keep the arrival cell clear of trees.");
            foreach (var tree in trees)
            {
                // The preview pine is two tiles wide and rises five tiles above its pivot.
                for (var north = tree.y + 1; north <= Math.Min(tree.y + 5, Height - 1); north++)
                for (var column = tree.x - 1; column <= tree.x + 1; column++)
                    if (open[north * Width + column] != 0)
                        throw new InvalidDataException("A tree hides open ground from the PixelWorld camera.");
            }
            var openCount = 0;
            foreach (var level in open) openCount += level;
            if (CountConnected(open, arrival, 1) != openCount)
                throw new InvalidDataException("Keep the open ground connected to the arrival by shared edges.");
            return trees;
        }

        private static int CountConnected(byte[] levels, Vector2Int arrival, int walkingLevel)
        {
            var seen = new HashSet<Vector2Int> { arrival };
            var pending = new Queue<Vector2Int>();
            pending.Enqueue(arrival);
            while (pending.Count > 0)
            {
                var cell = pending.Dequeue();
                foreach (var offset in Neighbors)
                {
                    var neighbor = cell + offset;
                    if (levels[neighbor.y * Width + neighbor.x] == walkingLevel && seen.Add(neighbor)) pending.Enqueue(neighbor);
                }
            }

            return seen.Count;
        }
    }
}
