// Draws cliff meshes (CliffMeshBuilder). Walls share projected rock, stone tones and moss patches.
// Caps take the painted ground (GroundPainter) a little further in, with a light lip inside the outline.
// Walls are lit by the way they face; caps take the baked shadow like the land's tops.
Shader "World/Cliff"
{
    Properties
    {
        [NoScaleOffset] _Side ("Connected wall rock (set at runtime)", 2D) = "white" {}
        [NoScaleOffset] _Growth ("Growth over the top edge (set at runtime)", 2D) = "black" {}
        [NoScaleOffset] _PaintedGround ("Painted ground (set at runtime)", 2D) = "white" {}
        _LipTint ("Lip tint (set at runtime)", Color) = (1.35, 1.35, 1.2, 1)
        _HasGrowth ("Use growth (set at runtime)", Float) = 0
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "PixelCliff"
            Tags { "LightMode" = "UniversalForward" }
            Cull Off

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"


            TEXTURE2D(_Side);
            TEXTURE2D(_Growth);
            TEXTURE2D(_PaintedGround);
            half4 _LipTint;
            half _HasGrowth;

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 uv : TEXCOORD0;
                float2 sample : TEXCOORD1;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 uv : TEXCOORD0;
                float2 sample : TEXCOORD3;
                float3 positionWS : TEXCOORD1;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.uv = input.uv;
                output.sample = input.sample;
                return output;
            }

            half4 GrowthTexel(int screenX, float row)
            {
                uint width, height;
                _Growth.GetDimensions(width, height);
                int blocks = (int)width / 16;
                int block = (int)(PixelHash(int2(screenX >> 4, 7)) * blocks) % blocks;
                return LOAD_TEXTURE2D(_Growth, int2(block * 16 + (screenX & 15), min((int)floor(row), (int)height - 1)));
            }

            // All faces share this projected pattern, including adjoining levels and the sides of ramps.
            half3 RockTexel(int2 screenTexel)
            {
                uint width, height;
                _Side.GetDimensions(width, height);
                int size = (int)height;
                int2 square = int2(floor(float2(screenTexel) / size));
                uint variants = width / height / 16u;
                // Both blocks touching an edge hash the same grid coordinate. Separate salts distinguish the axes.
                uint west = (uint)(PixelHash(square + int2(71, 13)) >= 0.5);
                uint east = (uint)(PixelHash(square + int2(72, 13)) >= 0.5);
                uint south = (uint)(PixelHash(square + int2(17, 63)) >= 0.5);
                uint north = (uint)(PixelHash(square + int2(17, 64)) >= 0.5);
                uint group = west | (east << 1) | (south << 2) | (north << 3);
                uint variant = min((uint)(PixelHash(square * 3 + 11) * variants), variants - 1u);
                int block = (int)(group * variants + variant);
                return LOAD_TEXTURE2D(_Side, int2(block * size + (screenTexel.x & (size - 1)), screenTexel.y & (size - 1))).rgb;
            }

            float CliffPatch(float2 position)
            {
                int2 cell = int2(floor(position));
                float2 blend = frac(position);
                blend = blend * blend * (3 - 2 * blend);
                float south = lerp(PixelHash(cell), PixelHash(cell + int2(1, 0)), blend.x);
                float north = lerp(PixelHash(cell + int2(0, 1)), PixelHash(cell + 1), blend.x);
                return lerp(south, north, blend.y);
            }

            half3 WallColor(float row, float3 positionWS, float2 style)
            {
                // Columns by screen texel, as on the land, so the rock's pixels stay upright and unsqueezed on any curve.
                int2 screenTexel = int2(floor(float2(positionWS.x - _WorldOrigin.x, positionWS.y - _WorldOrigin.y - positionWS.z) * 16));
                half3 color = RockTexel(screenTexel);
                // These fields span several rock blocks and follow the same projection across bends and stacked walls.
                float tone = CliffPatch(screenTexel / float2(56, 36) + float2(31, 19));
                color *= lerp(half3(0.78, 0.85, 0.91), half3(1.12, 0.98, 0.77), tone);
                if (_HasGrowth > 0.5)
                {
                    float moss = CliffPatch(screenTexel / float2(42, 32) - float2(17, 29));
                    // Break the patch edge into small pixel clusters while keeping the rock's cracks visible underneath.
                    float speckle = PixelHash((screenTexel >> 1) + int2(53, 107));
                    float cover = smoothstep(0.58, 0.78, moss + (speckle - 0.5) * 0.15);
                    color *= lerp(half3(1, 1, 1), half3(0.47, 0.57, 0.27), cover);
                    if (style.x > 0)
                    {
                        half4 growth = GrowthTexel(screenTexel.x, row);
                        color = lerp(color, growth.rgb, growth.a * style.x * lerp(0.55, 1, moss));
                    }
                }
                return color * lerp(half3(1, 1, 1), _PixelAwayTint.rgb, style.y);
            }

            half3 CapColor(float across, float3 positionWS, float2 inward)
            {
                // The ground comes from a little further in, so ground from below the drop never shows on the top.
                uint width, height;
                _PaintedGround.GetDimensions(width, height);
                int2 ground = clamp(int2(floor((positionWS.xy - _WorldOrigin.xy + inward) * 16)), int2(0, 0), int2(width - 1, height - 1));
                half3 color = LOAD_TEXTURE2D(_PaintedGround, ground).rgb;
                // The outermost texel is left to the outline strip drawn over it.
                if (across >= 1) color = saturate(color * _LipTint.rgb);
                return PixelInCastShadow(positionWS.xy) ? color * _PixelShadowTint.rgb : color;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                half3 color = abs(input.uv.z - 1) < 0.5
                    ? CapColor(input.uv.y, input.positionWS, input.sample)
                    : WallColor(input.uv.y, input.positionWS, input.sample);
                return half4(PixelDaylit(color, input.positionWS), 1);
            }
            ENDHLSL
        }
    }
}
