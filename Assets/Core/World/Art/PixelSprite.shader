// Draws upright sprites in their own colors, tinted by the renderer's color. Transparent texels are cut out and the
// rest write depth, so terrain and other sprites hide them correctly; a renderer faded below full alpha thins out by an
// ordered dither (PixelDitherClip). Each texel is tested for terrain shadow at its own height, so a shadow edge crosses
// the sprite row by row instead of darkening it all at once.
Shader "World/Sprite"
{
    Properties
    {
        [PerRendererData] _MainTex ("Sprite sheet", 2D) = "white" {}
        _Emission ("Emission strength (0 = fully daylit)", Range(0, 1)) = 0
        _EmissionBoost ("Emission HDR boost (for future bloom)", Range(1, 4)) = 1
    }

    SubShader
    {
        Tags { "RenderType" = "TransparentCutout" "RenderPipeline" = "UniversalPipeline" "Queue" = "AlphaTest" }
        Cull Off

        Pass
        {
            Name "PixelSprite"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_MainTex);
            CBUFFER_START(UnityPerMaterial)
                float _Emission, _EmissionBoost;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
                half4 color : COLOR;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 positionWS : TEXCOORD1;
                half4 color : COLOR;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.uv = input.uv;
                output.color = input.color * unity_SpriteColor;
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                half4 color = PixelLoad(_MainTex, input.uv);
                clip(color.a - 0.5);
                PixelDitherClip(input.color.a, input.positionCS);
                color.rgb *= input.color.rgb;
                if (PixelInShadowAt(input.positionWS))
                    color.rgb = lerp(color.rgb * _PixelShadowTint.rgb, color.rgb, _Emission);
                return half4(PixelDaylitEmissive(color.rgb, input.positionWS, _Emission, _EmissionBoost), 1);
            }
            ENDHLSL
        }
    }
}
