// Shows a model captured at several times the world's resolution (ModelSprite) as pixel art: each world pixel is the average
// of the samples under it, which steadies the picture as the model turns. A pixel is solid where at least _Cover of its
// samples are, and an empty pixel beside a solid one is the outline. Colours are cut to _Colours levels per channel with
// an ordered dither fixed to the world's pixel grid, so the pattern does not move as the model turns. The quad stands upright like a sprite and writes
// depth, so the world hides and is hidden by it as by any sprite.
Shader "World/Model Sprite"
{
    Properties
    {
        [HideInInspector] _Capture ("Capture", 2D) = "black" {}
        _OutlineColor ("Outline colour", Color) = (0.12, 0.07, 0.06, 1)
        _Cover ("Share of a pixel the model must fill to show", Range(0.05, 1)) = 0.5
        _Colours ("Colour levels per channel (0 = keep the colours)", Range(0, 16)) = 0
        _Dither ("How far the ordered dither spreads between levels", Range(0, 1)) = 0.8
    }

    SubShader
    {
        Tags { "RenderType" = "TransparentCutout" "RenderPipeline" = "UniversalPipeline" "Queue" = "AlphaTest" }
        Cull Off

        Pass
        {
            Name "PixelModelSprite"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            TEXTURE2D(_Capture);

            CBUFFER_START(UnityPerMaterial)
                half4 _OutlineColor;
                float _Cover, _Colours, _Dither;
                float4 _Size;   // xy: size in world pixels, z: samples per pixel along a side
            CBUFFER_END

            struct Attributes { float4 positionOS : POSITION; float2 uv : TEXCOORD0; };
            struct Varyings { float4 positionCS : SV_POSITION; float2 uv : TEXCOORD0; };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionCS = TransformObjectToHClip(input.positionOS.xyz);
                output.uv = input.uv;
                return output;
            }

            // Colour (averaged over the samples the model covers) and the share of the pixel it covers.
            float4 Pixel(int2 pixel)
            {
                if (any(pixel < 0) || any(pixel >= int2(_Size.xy))) return 0;
                int samples = (int)_Size.z;
                float4 sum = 0;
                [loop] for (int y = 0; y < samples; y++)
                    [loop] for (int x = 0; x < samples; x++)
                    {
                        float4 c = LOAD_TEXTURE2D(_Capture, pixel * samples + int2(x, y));
                        sum += float4(c.rgb * c.a, c.a);
                    }
                return float4(sum.rgb / max(sum.a, 1e-4), sum.a / (samples * samples));
            }

            // 4x4 ordered dither threshold, 0 to 1, by world pixel.
            float Bayer(int2 pixel)
            {
                const float bayer[16] = { 0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5 };
                return (bayer[(pixel.y & 3) * 4 + (pixel.x & 3)] + 0.5) / 16;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                int2 pixel = int2(floor(input.uv * _Size.xy));
                float4 here = Pixel(pixel);
                if (here.a >= _Cover)
                {
                    half3 color = here.rgb;
                    if (_Colours > 0)
                    {
                        // Levels are even steps of perceived brightness; the dither nudges a pixel to the next level in
                        // proportion to how far it lies between two.
                        half3 seen = pow(max(color, 0), 0.4545);
                        seen = floor(seen * _Colours + 0.5 + (Bayer(pixel) - 0.5) * _Dither) / _Colours;
                        color = pow(saturate(seen), 2.2);
                    }
                    return half4(color, 1);
                }
                if (Pixel(pixel + int2(1, 0)).a >= _Cover || Pixel(pixel - int2(1, 0)).a >= _Cover ||
                    Pixel(pixel + int2(0, 1)).a >= _Cover || Pixel(pixel - int2(0, 1)).a >= _Cover)
                    return half4(_OutlineColor.rgb, 1);
                clip(-1);
                return 0;
            }
            ENDHLSL
        }
    }
}
