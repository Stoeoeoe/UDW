using System;
using System.Collections.Generic;
using System.Linq;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    public class GroundPainterTests
    {
        private readonly List<Object> _created = new();

        [TearDown]
        public void TearDown()
        {
            foreach (var created in _created) Object.DestroyImmediate(created);
            _created.Clear();
        }

        /// <summary>Tiles of one colour per variant, so a painted texel tells which material and variant it shows.</summary>
        private Texture2D Tiles(params Color32[] variants)
        {
            var texture = new Texture2D(16 * variants.Length, 16, TextureFormat.RGBA32, false);
            var pixels = new Color32[texture.width * 16];
            for (var y = 0; y < 16; y++)
            for (var x = 0; x < texture.width; x++)
                pixels[y * texture.width + x] = variants[x / 16];
            texture.SetPixels32(pixels);
            texture.Apply();
            _created.Add(texture);
            return texture;
        }

        /// <summary>One 4 px stamp, filled with the colour.</summary>
        private Texture2D Stamp(Color32 colour)
        {
            var texture = new Texture2D(4, 4, TextureFormat.RGBA32, false);
            texture.SetPixels32(Enumerable.Repeat(colour, 16).ToArray());
            texture.Apply();
            _created.Add(texture);
            return texture;
        }

        /// <summary>A palette whose material i is the grey (i * 20, i * 20, i * 20), with no rim tint.</summary>
        private TerrainPalette Palette(Action<TerrainDefinition> grass = null)
        {
            var palette = ScriptableObject.CreateInstance<TerrainPalette>();
            palette.rimTint = Color.white;
            var definitions = new List<TerrainDefinition>();
            foreach (GroundMaterial material in Enum.GetValues(typeof(GroundMaterial)))
            {
                var definition = ScriptableObject.CreateInstance<TerrainDefinition>();
                definition.material = material;
                definition.tiles = Tiles(Grey(material));
                if (material == GroundMaterial.Grass) grass?.Invoke(definition);
                definitions.Add(definition);
                _created.Add(definition);
            }

            palette.definitions = definitions.ToArray();
            _created.Add(palette);
            return palette;
        }

        private static Color32 Grey(GroundMaterial material) => new((byte)((int)material * 20), (byte)((int)material * 20), (byte)((int)material * 20), 255);

        /// <summary>Paints the materials on flat ground, or on the given levels.</summary>
        private static Color32[] Paint(GroundMaterialMap materials, TerrainPalette palette, int seed = 1, WorldMaps maps = null)
        {
            maps ??= new WorldMaps(materials.Width / GroundMaterialMap.CellsPerTile, materials.Height / GroundMaterialMap.CellsPerTile);
            return GroundPainter.PaintPixels(materials, maps, new TerrainHeightField(maps, seed), palette, seed, Array.Empty<GroundRoad>());
        }

        [Test]
        public void AStampDrawsItsPixelsOverTheGroundInTheirAuthoredColourAndKeepsItsTransparentOnes()
        {
            // A two-tile sheet: a red tile, then a clear tile with one half-transparent blue texel at its bottom left.
            var red = new Color32(200, 0, 0, 255);
            var sheet = new Texture2D(32, 16, TextureFormat.RGBA32, false);
            var art = new Color32[32 * 16];
            for (var y = 0; y < 16; y++)
            for (var x = 0; x < 32; x++)
                art[y * 32 + x] = x < 16 ? red : new Color32(0, 0, 0, 0);
            art[16] = new Color32(0, 0, 200, 128);
            sheet.SetPixels32(art);
            sheet.Apply();
            _created.Add(sheet);

            // Ground of three by two tiles; the stamp covers the top row's two east tiles.
            const int width = 48;
            var grey = new Color32(100, 100, 100, 255);
            var ground = Enumerable.Repeat(grey, width * 32).ToArray();
            GroundPainter.PaintStamps(ground, width, new[]
            {
                new Core.Tile.Vulcanus.VulcanusImportedMap.PlacedStamp
                    { instanceId = "flowers", sheet = sheet, pixels = new RectInt(0, 0, 32, 16), tile = new Vector2Int(1, 1) },
            });

            Assert.That(ground[16 * width + 16], Is.EqualTo(red), "The red tile lies on the stamp's first tile.");
            Assert.That(ground[31 * width + 31], Is.EqualTo(red));
            Assert.That(ground[16 * width + 15], Is.EqualTo(grey), "The ground west of the stamp is untouched.");
            Assert.That(ground[15 * width + 16], Is.EqualTo(grey), "The ground south of the stamp is untouched.");
            Assert.That(ground[20 * width + 40], Is.EqualTo(grey), "Clear texels keep the ground.");
            var blended = ground[16 * width + 32];
            Assert.That(blended.r, Is.InRange(49, 51), "A half-transparent texel blends halfway over the ground.");
            Assert.That(blended.b, Is.InRange(149, 151));
            Assert.That(blended.a, Is.EqualTo(255), "The ground stays opaque.");
        }

        [Test]
        public void GrassVariationFollowsTheBakedMoistureOfEachTile()
        {
            var dryGrass = new Color32(215, 170, 90, 255);
            var palette = Palette(grass => grass.variations = new[]
            {
                new TerrainVariation
                {
                    id = "base:dry-grass", tiles = Tiles(dryGrass), input = TerrainVariationInput.Moisture,
                    lessThan = true, threshold = 0.4f, coverage = 1, patchSize = 5,
                },
            });
            var materials = new GroundMaterialMap(2, 1);
            materials.FillTiles(new RectInt(0, 0, 2, 1), GroundMaterial.Grass);
            var map = new WorldMaps(2, 1, new[] { 0.2f, 0.8f });

            var painted = Paint(materials, palette, maps: map);

            Assert.That(painted[8], Is.EqualTo(dryGrass));
            Assert.That(painted[24], Is.EqualTo(Grey(GroundMaterial.Grass)));
        }

        [Test]
        public void BaseAndVariationTileWeightsCanExcludeArtFromTheStrip()
        {
            var grass = new Color32(40, 100, 45, 255);
            var straw = new Color32(210, 170, 90, 255);
            var palette = Palette(definition =>
            {
                definition.tiles = Tiles(straw, grass);
                definition.tileWeights = new[] { 0, 1 };
                definition.variations = new[]
                {
                    new TerrainVariation
                    {
                        id = "base:dry-grass", tiles = Tiles(straw, grass), tileWeights = new[] { 1, 0 },
                        input = TerrainVariationInput.Moisture, lessThan = true, threshold = 0.4f, coverage = 1, patchSize = 5,
                    },
                };
            });
            var materials = new GroundMaterialMap(2, 1);
            materials.FillTiles(new RectInt(0, 0, 2, 1), GroundMaterial.Grass);
            var maps = new WorldMaps(2, 1, new[] { 0.8f, 0.2f });

            var painted = Paint(materials, palette, maps: maps);

            Assert.That(painted[8], Is.EqualTo(grass));
            Assert.That(painted[24], Is.EqualTo(straw));
        }

        [Test]
        public void TwoMaterialsMixRaggedlyOverAFewTexelsEitherSideOfTheirBorder()
        {
            // Sand in the west half, grass in the east half, the border at texel 32.
            var materials = new GroundMaterialMap(4, 1);
            materials.FillTiles(new RectInt(0, 0, 2, 1), GroundMaterial.Sand);
            materials.FillTiles(new RectInt(2, 0, 2, 1), GroundMaterial.Grass);

            var pixels = Paint(materials, Palette());

            int grassIntoSand = 0, sandIntoGrass = 0;
            for (var y = 0; y < 16; y++)
            for (var x = 0; x < 64; x++)
            {
                var pixel = pixels[y * 64 + x];
                var expected = Grey(x < 32 ? GroundMaterial.Sand : GroundMaterial.Grass);
                if (pixel.Equals(expected)) continue;
                Assert.That(pixel, Is.EqualTo(Grey(x < 32 ? GroundMaterial.Grass : GroundMaterial.Sand)), $"Texel {x},{y}");
                Assert.That(Mathf.Abs(x + 0.5f - 32), Is.LessThan(2), $"Texel {x},{y} mixes only near the border.");
                if (x < 32) grassIntoSand++;
                else sandIntoGrass++;
            }

            Assert.That(grassIntoSand, Is.GreaterThan(0));
            Assert.That(sandIntoGrass, Is.GreaterThan(0), "The mix goes both ways.");
        }

        [TestCase(64)]
        [TestCase(127)]
        public void ACellBlendingTwoMaterialsShowsEachOnItsShareOfTexels(int sandWeight)
        {
            var materials = new GroundMaterialMap(6, 6);
            for (var y = 0; y < materials.Height; y++)
            for (var x = 0; x < materials.Width; x++)
                materials.Set(x, y, GroundMaterial.Grass, GroundMaterial.Sand, (byte)sandWeight);

            var pixels = Paint(materials, Palette());

            var sand = pixels.Count(pixel => pixel.Equals(Grey(GroundMaterial.Sand)));
            Assert.That(pixels.Count(pixel => pixel.Equals(Grey(GroundMaterial.Grass))) + sand, Is.EqualTo(pixels.Length),
                "Every texel is one of the two materials, never a mix of their colours.");
            Assert.That(sand / (float)pixels.Length, Is.EqualTo(sandWeight / 255f).Within(0.05f));
        }

        [Test]
        public void ATileIsMainlyTheMaterialWithTheMostWeightOverItsCells()
        {
            var materials = new GroundMaterialMap(1, 1);
            for (var y = 0; y < 4; y++)
            for (var x = 0; x < 4; x++)
                materials.Set(x, y, GroundMaterial.Grass, GroundMaterial.Sand, 100);
            materials.Set(0, 0, GroundMaterial.Sand);
            Assert.That(materials.MainAt(0, 0), Is.EqualTo(GroundMaterial.Grass), "Grass weighs 15 x 155 against sand's 255 + 15 x 100.");

            for (var x = 1; x < 4; x++) materials.Set(x, 0, GroundMaterial.Sand);
            Assert.That(materials.MainAt(0, 0), Is.EqualTo(GroundMaterial.Sand), "Sand now weighs 4 x 255 + 12 x 100.");
        }

        [Test]
        public void GroundKeepsToItsLevelWhereARoundedPlateauEdgeLeavesTheTileBorders()
        {
            // A sand plateau one level up on grass, which would mix ragged into the sand if they met on one level.
            var maps = new WorldMaps(6, 6);
            var materials = new GroundMaterialMap(6, 6);
            materials.FillTiles(new RectInt(0, 0, 6, 6), GroundMaterial.Grass);
            var plateau = new RectInt(2, 2, 3, 2);
            materials.FillTiles(plateau, GroundMaterial.Sand);
            foreach (var tile in plateau.allPositionsWithin) maps.Levels[maps.Index(tile.x, tile.y)] = 1;
            var heights = new TerrainHeightField(maps, 1);

            var pixels = GroundPainter.PaintPixels(materials, maps, heights, Palette(), 1, Array.Empty<GroundRoad>());

            var movedOff = 0;
            for (var y = 0; y < heights.Height; y++)
            for (var x = 0; x < heights.Width; x++)
            {
                var high = heights.Heights[y * heights.Width + x] >= 1;
                if (high != plateau.Contains(new Vector2Int(x / 16, y / 16))) movedOff++;
                Assert.AreEqual(Grey(high ? GroundMaterial.Sand : GroundMaterial.Grass), pixels[y * heights.Width + x],
                    $"Texel {x},{y} at level {(high ? 1 : 0)}");
            }

            Assert.Greater(movedOff, 0, "The plateau's outline should leave the tile borders somewhere, or the test proves nothing.");
        }

        [Test]
        public void ARoadPaintsItsMaterialAlongItsCurveButNotOverACliff()
        {
            // Grass with a raised strip along the north; a dirt road two tiles wide runs east along the foot of its cliff.
            var maps = new WorldMaps(8, 6);
            var materials = new GroundMaterialMap(8, 6);
            materials.FillTiles(new RectInt(0, 0, 8, 6), GroundMaterial.Grass);
            for (var x = 0; x < 8; x++)
            for (var y = 3; y < 6; y++)
                maps.Levels[maps.Index(x, y)] = 1;
            var heights = new TerrainHeightField(maps, 1);
            var road = new GroundRoad(new[] { new Vector2(0, 2.5f), new Vector2(8, 2.5f) }, 2, GroundMaterial.Dirt);

            var pixels = GroundPainter.PaintPixels(materials, maps, heights, Palette(), 1, new[] { road });

            // Road texels are worn a little lighter or darker, so they match their material's grey within a few steps.
            bool Shows(GroundMaterial expected, float x, float y) =>
                Mathf.Abs(pixels[(int)(y * 16) * heights.Width + (int)(x * 16)].r - Grey(expected).r) <= 4;
            // On the road's level, its middle and most of its width.
            Assert.IsTrue(Shows(GroundMaterial.Dirt, 4, 2.5f));
            Assert.IsTrue(Shows(GroundMaterial.Dirt, 4, 1.9f));
            // Beyond its edge, and up the cliff it runs along, the ground stays.
            Assert.IsTrue(Shows(GroundMaterial.Grass, 4, 1.2f));
            for (var y = 0; y < heights.Height; y++)
            for (var x = 0; x < heights.Width; x++)
                if (heights.Heights[y * heights.Width + x] >= 1)
                    Assert.AreEqual(Grey(GroundMaterial.Grass), pixels[y * heights.Width + x], $"Texel {x},{y} on the cliff top");
        }

        [Test]
        public void ARoadFadesIntoTheGroundWhereItMeetsAGap()
        {
            var maps = new WorldMaps(10, 3);
            var materials = new GroundMaterialMap(10, 3);
            materials.FillTiles(new RectInt(0, 0, 10, 3), GroundMaterial.Grass);
            var heights = new TerrainHeightField(maps, 1);
            var road = new GroundRoad(new[] { new Vector2(0, 1.5f), new Vector2(10, 1.5f) }, 1, GroundMaterial.Dirt, fadesOut: true);

            var pixels = GroundPainter.PaintPixels(materials, maps, heights, Palette(), 1, new[] { road });

            int Painted(int tileX)
            {
                var count = 0;
                for (var y = 16; y < 32; y++)
                for (var x = tileX * 16; x < tileX * 16 + 16; x++)
                    if (Mathf.Abs(pixels[y * heights.Width + x].r - Grey(GroundMaterial.Dirt).r) <= 4) count++;
                return count;
            }

            // Full in the middle, thinning out over its last tile and a half; its start, at a stop, does not fade.
            Assert.Greater(Painted(5), 150);
            Assert.Greater(Painted(0), 150);
            Assert.Less(Painted(9), Painted(5) / 2);
            Assert.Less(Painted(9), Painted(8));
        }

        [Test]
        public void APatchyTrailBreaksIntoBarePatchesAndTroddenGrass()
        {
            var maps = new WorldMaps(10, 5);
            var materials = new GroundMaterialMap(10, 5);
            materials.FillTiles(new RectInt(0, 0, 10, 5), GroundMaterial.Grass);
            var heights = new TerrainHeightField(maps, 1);
            var trail = new GroundRoad(new[] { new Vector2(0, 2.5f), new Vector2(10, 2.5f) }, 1.5f, GroundMaterial.Dirt, patchy: true);

            var pixels = GroundPainter.PaintPixels(materials, maps, heights, Palette(), 1, new[] { trail });

            // Each texel is untouched grass, a bare patch of dirt or trodden grass, which is lighter, drier grass.
            var grass = Grey(GroundMaterial.Grass);
            int bare = 0, trodden = 0, middle = 0;
            for (var y = 0; y < heights.Height; y++)
            for (var x = 16; x < heights.Width - 16; x++)
            {
                var pixel = pixels[y * heights.Width + x];
                var isGrass = pixel.Equals(grass);
                var isBare = pixel.r <= Grey(GroundMaterial.Dirt).r + 2;
                if (Mathf.Abs(y + 0.5f - 40) > 12 + 5) Assert.IsTrue(isGrass, $"Texel {x},{y} beyond the trail is patched");
                if (Mathf.Abs(y + 0.5f - 40) >= 6) continue;
                middle++;
                if (isBare) bare++;
                else if (!isGrass) trodden++;
            }

            Assert.Greater(bare, 0, "Some of the trail's middle should be worn through to bare ground.");
            Assert.Greater(trodden, 0, "Some of the trail should be trodden grass.");
            Assert.Greater(bare + trodden, middle / 3, "Most of the trail's middle should be trodden.");
            Assert.Less(bare + trodden, middle, "The trail should break into patches, not run solid.");
        }

        [Test]
        public void APondsBedIsMudWithoutTheGroundsDetail()
        {
            var maps = new WorldMaps(4, 4);
            var materials = new GroundMaterialMap(4, 4);
            materials.FillTiles(new RectInt(0, 0, 4, 4), GroundMaterial.Grass);
            var heights = new TerrainHeightField(maps, 1);
            var beds = new byte[heights.Width * heights.Height];
            for (var y = 16; y < 48; y++)
            for (var x = 16; x < 48; x++)
                beds[y * heights.Width + x] = 1;
            var flowers = Stamp(new Color32(255, 0, 255, 255));
            var palette = Palette(grass => grass.scatter = new[] { new TerrainScatter { stamps = flowers, perTile = 4 } });

            var pixels = GroundPainter.PaintPixels(materials, maps, heights, palette, 1, Array.Empty<GroundRoad>(), beds);

            for (var i = 0; i < beds.Length; i++)
                if (beds[i] != 0) Assert.AreEqual(Grey(GroundMaterial.Mud), pixels[i], $"Texel {i % heights.Width},{i / heights.Width} under the pond");
        }

        [Test]
        public void TillingPaintsABedThatWateringDarkensAndUntillingRestores()
        {
            var maps = new WorldMaps(4, 4);
            var materials = new GroundMaterialMap(4, 4);
            materials.FillTiles(new RectInt(0, 0, 4, 4), GroundMaterial.Grass);
            var palette = Palette();
            Color32 tilled = new(150, 90, 40, 255), watered = new(90, 50, 20, 255);
            palette.tilledTiles = Tiles(tilled);
            palette.wateredTiles = Tiles(watered);
            palette.farmlandEdgeTint = new Color32(128, 128, 128, 255);
            var canvas = new GroundCanvas(materials, maps, new TerrainHeightField(maps, 1), palette, 1);
            _created.Add(canvas.Texture);
            var before = canvas.Texture.GetPixels32();
            Color32 At(int x, int y) => canvas.Texture.GetPixel(x, y);

            canvas.SetFarmland(new Vector2Int(1, 1), true, false);
            Assert.AreEqual(tilled, At(24, 24), "The tile's middle shows tilled soil.");
            Assert.AreEqual(new Color32(75, 45, 20, 255), At(16, 24), "Its side meeting untilled ground takes the edge tint.");
            Assert.AreEqual(before[24 * 64 + 40], At(40, 24), "The tile beside it is untouched.");

            // A tilled neighbour joins the bed: the side between them loses its edge.
            canvas.SetFarmland(new Vector2Int(2, 1), true, false);
            Assert.AreEqual(tilled, At(31, 24));

            canvas.SetFarmland(new Vector2Int(1, 1), true, true);
            Assert.AreEqual(watered, At(24, 24));

            canvas.SetFarmland(new Vector2Int(1, 1), false, false);
            canvas.SetFarmland(new Vector2Int(2, 1), false, false);
            CollectionAssert.AreEqual(before, canvas.Texture.GetPixels32(), "Untilling brings the ground back as painted.");
        }

        [Test]
        public void EveryTileTakesOneOfItsMaterialsVariantsAndBordersOverLowerMaterialsTakeTheRimTint()
        {
            Color32 light = new(200, 200, 200, 255), dark = new(160, 160, 160, 255);
            var palette = Palette(grass => grass.tiles = Tiles(light, dark));
            palette.rimTint = new Color(0.5f, 0.5f, 0.5f);
            var materials = new GroundMaterialMap(8, 8);
            materials.FillTiles(new RectInt(0, 0, 8, 8), GroundMaterial.Grass);
            materials.FillTiles(new RectInt(3, 3, 2, 2), GroundMaterial.Sand);

            var pixels = Paint(materials, palette);

            // Away from the sand, each tile is wholly one variant, and both variants occur.
            var seen = new HashSet<Color32>();
            foreach (var (tx, ty) in new[] { (0, 0), (7, 0), (0, 7), (7, 7), (1, 6), (6, 1) })
            {
                var colour = pixels[ty * 16 * 128 + tx * 16];
                Assert.That(colour.Equals(light) || colour.Equals(dark), Is.True);
                for (var y = 0; y < 16; y++)
                for (var x = 0; x < 16; x++)
                    Assert.That(pixels[(ty * 16 + y) * 128 + tx * 16 + x], Is.EqualTo(colour));
                seen.Add(colour);
            }

            Assert.That(seen, Has.Count.EqualTo(2));
            // Grass texels touching the sand are darkened by the rim tint.
            var rimmed = pixels.Count(pixel => pixel.Equals(new Color32(100, 100, 100, 255)) || pixel.Equals(new Color32(80, 80, 80, 255)));
            Assert.That(rimmed, Is.GreaterThan(0));
        }

        [Test]
        public void PatchesCoverRoughlyTheirAmountOfTheMaterial()
        {
            Color32 dry = new(250, 200, 0, 255);
            int Covered(float amount)
            {
                var palette = Palette(grass =>
                {
                    grass.patchTiles = Tiles(dry);
                    grass.patchSize = 3;
                    grass.patchAmount = amount;
                });
                var materials = new GroundMaterialMap(48, 48);
                materials.FillTiles(new RectInt(0, 0, 48, 48), GroundMaterial.Grass);
                return Paint(materials, palette).Count(pixel => pixel.Equals(dry));
            }

            const int all = 48 * 48 * 256;
            Assert.That(Covered(0), Is.EqualTo(0));
            Assert.That(Covered(1), Is.EqualTo(all));
            Assert.That(Covered(0.3f) / (float)all, Is.EqualTo(0.3f).Within(0.12f));
        }

        [Test]
        public void ScatterStaysOnItsMaterialClearOfOthersAndOnlyInClumps()
        {
            Color32 flower = new(255, 0, 255, 255);
            var materials = new GroundMaterialMap(24, 24);
            materials.FillTiles(new RectInt(0, 0, 24, 24), GroundMaterial.Grass);
            materials.FillTiles(new RectInt(0, 0, 12, 24), GroundMaterial.Sand);

            TerrainPalette Scattering(float clumpSize, float clumpAmount) => Palette(grass => grass.scatter = new[]
            {
                new TerrainScatter { stamps = Stamp(flower), perTile = 2, edgeClearance = 3, clumpSize = clumpSize, clumpAmount = clumpAmount },
            });

            var even = Paint(materials, Scattering(0, 0));
            var flowers = Enumerable.Range(0, even.Length).Where(i => even[i].Equals(flower)).ToArray();
            Assert.That(flowers, Is.Not.Empty);
            // The grass starts at x = 192; stamps keep three texels clear of the sand, whatever the ragged border.
            Assert.That(flowers.All(i => i % 384 >= 192), Is.True);

            Assert.That(Paint(materials, Scattering(2, 0)).Count(pixel => pixel.Equals(flower)), Is.EqualTo(0), "No clumps, no flowers.");
            var clumped = Paint(materials, Scattering(2, 0.3f)).Count(pixel => pixel.Equals(flower));
            Assert.That(clumped, Is.GreaterThan(0).And.LessThan(flowers.Length));

            Assert.That(Paint(materials, Scattering(0, 0)), Is.EqualTo(even), "The same seed paints the same ground.");
        }

        [Test]
        public void APaletteMissingAMaterialFails()
        {
            var palette = Palette();
            palette.definitions = palette.definitions.Where(definition => definition.material != GroundMaterial.Mud).ToArray();

            var error = Assert.Throws<InvalidOperationException>(() => palette.ByMaterial());
            Assert.That(error.Message, Does.Contain("Mud"));
        }
    }
}
