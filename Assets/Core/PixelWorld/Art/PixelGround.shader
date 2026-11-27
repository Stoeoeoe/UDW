// Draws the ground of a pixel world from its material map (GroundMaterialMap): each texel takes the color of the
// material covering it, from that material's sample tile in the ground sheet (one row per material, VARIATIONS tiles per
// row); every world tile picks one variation. Materials are stacked: next to a cell of a material stacked higher, a texel is taken over by
// that material within a ragged reach, so borders are crisp texel steps that bulge and recede instead of following the
// cell grid. The texels of a material that border a material stacked lower are darkened by the rim tint. Light is stepped like
// the terrain: level marks and baked cast shadows (PixelLightTop).
Shader "PixelWorld/Ground"
{
    Properties
    {
        [NoScaleOffset] _MaterialMap ("Material map (set at runtime)", 2D) = "black" {}
        [NoScaleOffset] _GroundTiles ("Ground sheet (set at runtime)", 2D) = "white" {}
        _RimTint ("Rim tint (borders over lower materials)", Color) = (0.72, 0.74, 0.86, 1)
        _LipTint ("Lip tint (south drops)", Color) = (1.35, 1.35, 1.2, 1)
        _OutlineTint ("Outline tint (outer edge of level changes)", Color) = (0.32, 0.34, 0.5, 1)
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "PixelGround"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "PixelWorld.hlsl"

            // Must match GroundMaterialMap.CellsPerTile and the number of GroundMaterial values.
            #define CELLS_PER_TILE 4
            #define TEXELS_PER_CELL (16 / CELLS_PER_TILE)
            #define MATERIAL_COUNT 8
            // Must match PixelWorldScenery.GroundTileVariations.
            #define VARIATIONS 4
            // Texels a material reaches into a neighbouring cell stacked lower, at most.
            #define REACH 2.5

            TEXTURE2D(_MaterialMap);
            TEXTURE2D(_GroundTiles);
            half4 _RimTint;
            half4 _LipTint;
            half4 _OutlineTint;

            struct Attributes
            {
                float4 positionOS : POSITION;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                return output;
            }

            float Hash(int2 p)
            {
                uint h = (uint)p.x * 73856093u ^ (uint)p.y * 19349663u;
                h ^= h >> 13;
                h *= 0x5bd1e995u;
                h ^= h >> 15;
                return (h & 0xffffu) / 65535.0;
            }

            // Cells outside the map repeat the nearest edge cell.
            int MaterialAt(int2 cell)
            {
                uint width, height;
                _MaterialMap.GetDimensions(width, height);
                cell = clamp(cell, int2(0, 0), int2(width - 1, height - 1));
                return (int)round(LOAD_TEXTURE2D(_MaterialMap, cell).r * 255);
            }

            // The material covering a texel (in texels from the maps' south-west corner).
            int MaterialAtTexel(int2 texel)
            {
                int2 cell = int2(floor(float2(texel) / TEXELS_PER_CELL));
                int material = MaterialAt(cell);
                // Two-texel bumps with a one-texel nudge keep the border ragged but chunky.
                float reach = REACH * (0.65 * Hash(texel >> 1) + 0.35 * Hash(texel + 7919));
                float2 center = texel + 0.5;
                [unroll]
                for (int dy = -1; dy <= 1; dy++)
                [unroll]
                for (int dx = -1; dx <= 1; dx++)
                {
                    int neighbour = MaterialAt(cell + int2(dx, dy));
                    if (neighbour <= material) continue;
                    float2 low = (cell + int2(dx, dy)) * TEXELS_PER_CELL;
                    float2 gap = max(max(low - center, center - (low + TEXELS_PER_CELL)), 0);
                    if (length(gap) < reach) material = neighbour;
                }
                return material;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                int2 texel = int2(floor((input.positionWS.xy - _PixelWorldOrigin.xy) * 16));
                int material = MaterialAtTexel(texel);
                bool rim = MaterialAtTexel(texel + int2(1, 0)) < material || MaterialAtTexel(texel - int2(1, 0)) < material
                    || MaterialAtTexel(texel + int2(0, 1)) < material || MaterialAtTexel(texel - int2(0, 1)) < material;
                int2 tile = texel >> 4;
                int variation = (int)(Hash(tile * 7 + material) * VARIATIONS) % VARIATIONS;
                int2 atlas = int2(variation * 16, (MATERIAL_COUNT - 1 - material) * 16) + (texel & 15);
                half3 color = LOAD_TEXTURE2D(_GroundTiles, atlas).rgb;
                if (rim) color *= _RimTint.rgb;
                return half4(PixelLightTop(color, input.positionWS.xy, _LipTint.rgb, _OutlineTint.rgb), 1);
            }
            ENDHLSL
        }
    }
}
