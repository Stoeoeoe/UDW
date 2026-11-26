// Draws the terrain index atlas through palette ramps. Lighting moves whole shades: faces turned away from the sun and
// tile tops inside the baked terrain shadows are darker by a fixed number of shades. Every output color is a palette color.
Shader "PixelWorld/RampTerrain"
{
    Properties
    {
        [NoScaleOffset] _IndexMap ("Index atlas (R shade, G ramp)", 2D) = "black" {}
        _ShadowShades ("Shades darker in cast shadow", Integer) = 2
        _AwayShades ("Shades darker facing away from the sun", Integer) = 1
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "RampTerrain"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "PixelWorld.hlsl"

            TEXTURE2D(_IndexMap);

            CBUFFER_START(UnityPerMaterial)
                int _ShadowShades;
                int _AwayShades;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                float2 uv : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 positionWS : TEXCOORD1;
                float3 normalWS : TEXCOORD2;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.normalWS = TransformObjectToWorldNormal(input.normalOS);
                output.uv = input.uv;
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                int2 rampShade = PixelRampShade(PixelLoad(_IndexMap, input.uv));
                int shade = rampShade.y;
                if (dot(input.normalWS, _PixelSunDirection.xyz) <= 0)
                    shade -= _AwayShades;
                else if (PixelInCastShadow(input.positionWS.xy))
                    shade -= _ShadowShades;
                return PixelPaletteColor(rampShade.x, shade);
            }
            ENDHLSL
        }
    }
}
